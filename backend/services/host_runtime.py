"""One isolated, ephemeral Codex stdio process per local hosting session."""
import asyncio
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from contextlib import asynccontextmanager


DISABLED = ("apps", "hooks", "multi_agent", "shell_tool", "unified_exec",
            "code_mode", "code_mode_host", "code_mode_only", "deferred_executor",
            "request_permissions_tool", "exec_permission_approvals", "multi_agent_v2",
            "shell_snapshot", "standalone_web_search", "enable_mcp_apps", "sleep_tool",
            "image_generation", "view_image", "js_repl", "skill_search", "memories",
            "remote_control", "remote_plugin", "tool_suggest", "auth_elicitation",
            "plugins", "plugin_sharing", "in_app_updates", "skill_mcp_dependency_install")


def host_environment():
    # A background Git helper can otherwise inherit the stdio pipe and hold the
    # temporary cwd after the server exits. This worker needs no Git transports.
    env = dict(os.environ, GIT_ALLOW_PROTOCOL="", GIT_TERMINAL_PROMPT="0")
    env.pop("ARKHAM_PROP_IMAGE_KEY", None)
    return env


class HostIsolationError(RuntimeError):
    pass


class HostQuotaError(RuntimeError):
    pass


async def shutdown(proc):
    if not proc.stdin.is_closing():
        proc.stdin.close()
    # Keep draining Windows pipes until the transport sees EOF, even on forced exit.
    drain = asyncio.create_task(proc.communicate())
    try:
        await asyncio.wait_for(asyncio.shield(drain), 5)
    except TimeoutError:
        if proc.returncode is None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
        await asyncio.wait_for(drain, 8)


def executable():
    if os.name == "nt":
        native = shutil.which("codex.exe")
        shim = shutil.which("codex.cmd")
        if shim:
            root = Path(shim).parent / "node_modules/@openai/codex/node_modules/@openai"
            matches = list(root.glob("codex-win32-*/vendor/*/bin/codex.exe"))
            if len(matches) == 1:
                native = str(matches[0])
    else:
        native = shutil.which("codex")
    if not native:
        raise RuntimeError("Codex CLI unavailable")
    return native


async def launch_args(cwd):
    cli = executable()
    listing = await asyncio.create_subprocess_exec(
        cli, "mcp", "list", "--json", cwd=cwd, env=host_environment(), stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        stdout, _ = await asyncio.wait_for(listing.communicate(), 15)
    finally:
        if listing.returncode is None:
            listing.kill()
            await listing.wait()
    if listing.returncode:
        raise RuntimeError("Cannot inventory MCP connections")
    args = [cli, "app-server", "--listen", "stdio://", "-c", 'web_search="disabled"']
    for server in json.loads(stdout):
        name = server["name"]
        if not all(c.isalnum() or c in "_-" for c in name):
            raise RuntimeError("Unsupported MCP name")
        args.extend(["-c", f'mcp_servers.{name}={{command="disabled",enabled=false}}'])
    for feature in DISABLED:
        args.extend(["-c", f"features.{feature}=false"])
    return args


class Host:
    preview = None

    def __init__(self, proc, tools, dispatch):
        self.proc = proc
        self.tools = tools
        self.dispatch = dispatch
        self.thread = self.turn_id = None
        self.sequence = 0
        self.lock = asyncio.Lock()

    async def send(self, message):
        self.proc.stdin.write(json.dumps(message).encode() + b"\n")
        await self.proc.stdin.drain()

    async def receive(self):
        line = await self.proc.stdout.readline()
        if not line:
            raise ConnectionError("Codex disconnected")
        msg = json.loads(line)
        if "id" in msg and "method" in msg:
            p = msg.get("params", {})
            if (msg["method"] == "item/tool/call" and self.turn_id
                    and p.get("threadId") == self.thread and p.get("turnId") == self.turn_id
                    and not p.get("namespace") and p.get("tool") in self.tools):
                result = await self.dispatch(p["tool"], p["arguments"])
                await self.send(dict(id=msg["id"], result=dict(success=True, contentItems=[
                    dict(type="inputText", text=json.dumps(result, ensure_ascii=False))])))
            else:
                await self.send(dict(id=msg["id"], error=dict(code=-32601, message="Unavailable")))
        return msg

    async def rpc(self, method, **params):
        self.sequence += 1
        await self.send(dict(id=self.sequence, method=method, params=params))
        while True:
            reply = await self.receive()
            if reply.get("id") == self.sequence and "method" not in reply:
                if "error" in reply:
                    raise RuntimeError(f"{method} failed")
                return reply["result"]

    async def initialize(self):
        await self.rpc("initialize", clientInfo=dict(name="arkham_host", version="0.1"),
                       capabilities=dict(experimentalApi=True))
        await self.send(dict(method="initialized"))

    async def start(self, cwd, instructions):
        await self.initialize()
        config = (await self.rpc("config/read"))["config"]
        servers = config.get("mcp_servers", {})
        status = await self.rpc("mcpServerStatus/list")
        if (any(s.get("enabled") is not False for s in servers.values())
                or any(s["name"] not in servers or s["tools"] or s["resources"]
                       or s["resourceTemplates"] for s in status["data"])
                or status.get("nextCursor")):
            raise HostIsolationError("Unexpected MCP connections")
        if (config.get("web_search") != "disabled"
                or any(config.get("features", {}).get(f) is not False for f in DISABLED)):
            raise HostIsolationError("Unexpected tools")
        result = await self.rpc("thread/start", cwd=cwd, ephemeral=True, environments=[],
                                sandbox="read-only", approvalPolicy="never",
                                baseInstructions=instructions, dynamicTools=list(self.tools.values()))
        if (not result["thread"].get("ephemeral") or result.get("approvalPolicy") != "never"
                or result.get("sandbox", {}).get("type") != "readOnly"
                or result["sandbox"].get("networkAccess", True)):
            raise HostIsolationError("Unexpected thread permissions")
        self.thread = result["thread"]["id"]

    async def interrupt(self):
        # The active turn owns the read loop. Do not start a second reader.
        if self.turn_id and self.proc.returncode is None:
            await self.send(dict(id="stop-" + self.turn_id, method="turn/interrupt",
                                 params=dict(threadId=self.thread, turnId=self.turn_id)))

    async def turn(self, text, timeout=100, *, output_schema=None):
        async with self.lock, asyncio.timeout(timeout):
            if not self.thread or self.turn_id:
                raise RuntimeError("Host needs restart")
            result = await self.rpc("turn/start", threadId=self.thread, outputSchema=output_schema,
                                    input=[dict(type="text", text=text)])
            self.turn_id = result["turn"]["id"]
            answer = None
            message_id = None
            partial = ""
            while True:
                msg = await self.receive()
                p = msg.get("params", {})
                if p.get("threadId") != self.thread:
                    continue
                if (self.preview and msg.get("method") == "item/agentMessage/delta"
                        and p.get("turnId") == self.turn_id and message_id and p.get("itemId") == message_id):
                    if len(partial) < 48000 and isinstance(p.get("delta"), str):
                        partial += p["delta"]
                        self.preview(partial)
                if msg.get("method") in ("item/started", "item/completed") and p.get("turnId") == self.turn_id:
                    item = p["item"]
                    if item["type"] == "agentMessage":
                        message_id = (item.get("id") if msg["method"] == "item/started"
                                      and item.get("phase") != "commentary" else None)
                        partial = ""
                    if (msg["method"] == "item/completed" and item["type"] == "agentMessage"
                            and item.get("phase") != "commentary"):
                        answer = item["text"]
                    if item["type"] not in ("agentMessage", "reasoning", "userMessage",
                                            "dynamicToolCall", "plan", "contextCompaction"):
                        raise HostIsolationError("Unexpected tool")
                if msg.get("method") == "turn/completed" and p["turn"]["id"] == self.turn_id:
                    self.turn_id = None
                    if p["turn"]["status"] == "interrupted":
                        raise InterruptedError("Host turn cancelled")
                    if p["turn"]["status"] != "completed" or not answer:
                        error = p["turn"].get("error") or {}
                        if error.get("codexErrorInfo") in ("usageLimitExceeded", "rateLimitExceeded"):
                            raise HostQuotaError("Usage limit reached")
                        raise RuntimeError("Incomplete turn")
                    return answer


@asynccontextmanager
async def workspace():
    folder = tempfile.TemporaryDirectory(prefix="arkham-host-")
    try:
        yield folder.name
    finally:
        # On Windows a terminating child can briefly retain the cwd handle.
        for delay in (0, 0.1, 0.3, 1, 2):
            await asyncio.sleep(delay)
            try:
                folder.cleanup()
                break
            except PermissionError:
                if delay == 2:
                    raise


@asynccontextmanager
async def open_host(tools, dispatch, instructions):
    async with workspace() as cwd:
        proc = await asyncio.create_subprocess_exec(
            *await launch_args(cwd), cwd=cwd, env=host_environment(), stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            limit=4 * 1024 * 1024, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        host = Host(proc, tools, dispatch)
        try:
            await asyncio.wait_for(host.start(cwd, instructions), 30)
            yield host
        finally:
            if proc.returncode is None:
                if host.turn_id:
                    try:
                        await host.interrupt()
                    except ConnectionError:
                        pass
            await shutdown(proc)
