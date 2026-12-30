"""Opt-in listeners for the running desktop app. Controlled only over the parent pipe."""

import asyncio
from contextlib import asynccontextmanager
from copy import copy
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import socket
import subprocess
import tarfile
import tempfile
import traceback

import httpx
import psutil
from starlette.responses import PlainTextResponse
from uvicorn.server import ServerState

# Checksums published at github.com/cloudflare/cloudflared/releases/tag/2026.12.2
VERSION = "2026.12.2"
DIGESTS = {
    "windows-amd64.exe": "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264",
    "darwin-arm64.tgz": "fc141a98e7ea45a691b9c5b72fde614b1e5f17bf4ae3e499084a8da6d6595082",
    "darwin-amd64.tgz": "9baf2bba0c2d8e7cf4e78e7a452cd69a045d4c02d4b46e2267d2bb8e5230bbe7",
}
QUICK_URL = re.compile(rb"https://[a-z0-9-]{1,63}\.trycloudflare\.com(?=\s|$)")
PRIVATE = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


class ShareError(Exception):
    pass


def lan_interface():
    stats = psutil.net_if_stats()
    choices = []
    for name, entries in psutil.net_if_addrs().items():
        if name not in stats or not stats[name].isup or re.search(
            r"vethernet|virtual|vmware|vbox|docker|wsl|loopback|vpn|clash|tun\d|tailscale",
            name, re.I,
        ):
            continue
        for addr in entries:
            if addr.family != socket.AF_INET or not addr.netmask:
                continue
            ip = ipaddress.IPv4Address(addr.address)
            network = ipaddress.IPv4Network((str(ip), addr.netmask), strict=False)
            if any(network.subnet_of(block) for block in PRIVATE):
                choices.append((ip, network))
    if not choices:
        raise ShareError("未找到局域网 IPv4 地址，请检查 Wi-Fi 或网线后重试。")
    # Consult the OS route without sending traffic. VPN routes may select a virtual NIC.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        try:
            sock.connect(("1.1.1.1", 53))
            preferred = sock.getsockname()[0]
            return next((pair for pair in choices if str(pair[0]) == preferred), choices[0])
        except OSError:
            return choices[0]


def verified(path, digest):
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


async def cloudflared(home, work, report):
    platform_file = "windows-amd64.exe" if os.name == "nt" else (
        "darwin-arm64.tgz" if platform.machine() == "arm64" else "darwin-amd64.tgz"
    )
    digest = DIGESTS[platform_file]
    tools = home / "tools"
    tools.mkdir(exist_ok=True)
    cache = tools / f"cloudflared-{VERSION}{Path(platform_file).suffix}"
    if not await asyncio.to_thread(verified, cache, digest):
        report("downloading")
        url = f"https://github.com/cloudflare/cloudflared/releases/download/{VERSION}/cloudflared-{platform_file}"
        try:
            with tempfile.TemporaryDirectory(dir=tools) as folder:
                part = Path(folder) / "download"
                async with httpx.AsyncClient(follow_redirects=True, timeout=30) as client:
                    async with client.stream("GET", url) as response:
                        response.raise_for_status()
                        with part.open("wb") as f:
                            async for chunk in response.aiter_bytes():
                                f.write(chunk)
                if not verified(part, digest):
                    raise ShareError("Cloudflare 组件校验失败，请重新下载。")
                part.replace(cache)
        except (httpx.HTTPError, OSError) as exc:
            raise ShareError("Cloudflare 组件下载失败，请检查 GitHub 连接和可用空间后重试。") from exc
    if os.name == "nt":
        return cache
    binary = work / "cloudflared"
    with tarfile.open(cache, "r:gz") as package:
        member = next(m for m in package if m.isfile() and Path(m.name).name == "cloudflared")
        with package.extractfile(member) as src, binary.open("wb") as dst:
            shutil.copyfileobj(src, dst)
    binary.chmod(0o700)
    return binary


class Listener:
    """Share one ASGI lifespan and database, with separate connection sets per listener."""

    def __init__(self, app, network=None):
        self.app = app
        self.network = network
        self.url = ""
        self.probe = "/.arkham-" + secrets.token_hex(16)
        self.ready = False

    async def __call__(self, scope, receive, send):
        headers = scope["headers"]
        host = self.url.partition("://")[2].encode()
        allowed = (
            host
            and [v for k, v in headers if k == b"host"] == [host]
            and all(v == self.url.encode() for k, v in headers if k == b"origin")
            and scope["path"].rstrip("/") != "/api/auth/setup"
        )
        if self.network:
            allowed = allowed and ipaddress.ip_address(scope["client"][0]) in self.network
        else:
            values = dict(headers)
            allowed = allowed and values.get(b"x-forwarded-proto") == b"https"
            try:
                peer = ipaddress.ip_address(values.get(b"cf-connecting-ip", b"").decode("ascii"))
                scope["client"] = (str(peer), 0)
            except ValueError:
                allowed = False
            scope["scheme"] = "wss" if scope["type"] == "websocket" else "https"
        if allowed and scope["type"] == "http" and scope["path"] == self.probe:
            return await PlainTextResponse(self.probe)(scope, receive, send)
        if not allowed or not self.ready:
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 1008})
            return await PlainTextResponse("Forbidden", status_code=403)(scope, receive, send)
        # Only the verified sharing listener can authorize same-origin player requests.
        scope["arkham.play"] = (scope["type"] == "http" and
                                [v for k, v in headers if k == b"origin"] == [self.url.encode()])
        scope["headers"] = [(k, v) for k, v in headers if not k.startswith(b"x-forwarded-")]
        await self.app(scope, receive, send)

    @asynccontextmanager
    async def listen(self, server, host, port):
        config = copy(server.config)
        config.loaded_app = self
        state = ServerState()
        state.default_headers = server.server_state.default_headers

        def protocol():
            return config.http_protocol_class(
                config=config, server_state=state, app_state=server.lifespan.state
            )

        sock = socket.socket()
        try:
            if os.name == "nt":
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            sock.bind((host, port))
            listener = await asyncio.get_running_loop().create_server(protocol, sock=sock)
        except BaseException:
            sock.close()
            raise
        try:
            yield listener.sockets[0].getsockname()[1]
        finally:
            self.ready = False
            listener.close()
            for connection in list(state.connections):
                connection.transport.abort()
            if state.tasks:
                _, pending = await asyncio.wait(list(state.tasks), timeout=2)
                for task in pending:
                    task.cancel()
            await listener.wait_closed()


async def check_public(listener, report):
    # A failed round trip from this computer says nothing about other networks.
    # Keep serving while DNS propagates, independently of the tunnel process.
    async with httpx.AsyncClient(timeout=5) as client:
        for attempt in range(24):
            try:
                result = await client.get(listener.url + listener.probe)
                if result.status_code == 200 and result.text == listener.probe:
                    report("active", listener.url)
                    return
            except httpx.HTTPError:
                pass
            if attempt == 3:
                report("unverified", listener.url)
            await asyncio.sleep(2 if attempt < 3 else 5)


async def monitor_cloud(proc, listener, report):
    async with asyncio.timeout(90):
        while line := await proc.stdout.readline():
            match = QUICK_URL.search(line)
            if match and not listener.url:
                listener.url = match[0].decode("ascii")
                report("assigned", listener.url)
            if listener.url and b"Registered tunnel connection" in line:
                listener.ready = True
                report("checking", listener.url)
                break
        else:
            raise ShareError("Cloudflare 未能建立连接，请检查网络后重试。")

    probe = asyncio.create_task(check_public(listener, report))
    try:
        while await proc.stdout.read(8192):
            pass
        raise ShareError("Cloudflare 通道已断开，请检查网络后重新创建。")
    finally:
        probe.cancel()
        await asyncio.gather(probe, return_exceptions=True)


async def run_cloud(server, app, home, report):
    with tempfile.TemporaryDirectory(prefix="arkham-tunnel-") as folder:
        work = Path(folder)
        binary = await cloudflared(home, work, report)
        report("connecting")
        config = work / "config.yml"
        config.write_text("{}\n")
        listener = Listener(app)
        async with listener.listen(server, "127.0.0.1", 0) as port:
            proc = await asyncio.create_subprocess_exec(
                str(binary), "tunnel", "--config", str(config), "--no-autoupdate",
                "--metrics", "127.0.0.1:0", "--protocol", "http2",
                "--url", f"http://127.0.0.1:{port}",
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                env={k: v for k, v in os.environ.items() if not k.upper().startswith("TUNNEL_")},
            )
            try:
                await monitor_cloud(proc, listener, report)
            finally:
                listener.ready = False
                if proc.returncode is None:
                    try:
                        proc.kill()
                    except ProcessLookupError:
                        pass
                await proc.wait()


async def run_lan(server, app, port, report):
    ip, network = await asyncio.to_thread(lan_interface)
    listener = Listener(app, network)
    listener.url = f"http://{ip}:{port}"
    async with listener.listen(server, str(ip), port):
        listener.ready = True
        report("active", listener.url)
        while True:
            await asyncio.sleep(5)
            if await asyncio.to_thread(lan_interface) != (ip, network):
                raise ShareError("局域网地址已变化，请重新开启局域网访问。")


class Sharing:
    def __init__(self, server, app, home, port, channel):
        self.server, self.app, self.home, self.port = server, app, home, port
        self.channel = channel
        self.tasks = {}

    def command(self, command):
        kind = command.removeprefix("stop-")
        if kind not in ("lan", "cloud"):
            return
        task = self.tasks.get(kind)
        if command.startswith("stop-"):
            if task and not task.done() and not task.cancelling():
                task.cancel()
        elif not task or task.done():
            task = asyncio.create_task(self.run(kind))
            self.tasks[kind] = task
            task.add_done_callback(lambda _: self.finished(kind, task))

    def finished(self, kind, task):
        error = "" if task.cancelled() else task.result()
        print(json.dumps({kind: dict(phase="off", error=error)}), file=self.channel, flush=True)

    async def run(self, kind):
        def report(phase, url="", error=""):
            data = dict(phase=phase, url=url, error=error)
            if phase == "unverified":
                data["warning"] = "通道已开启，本机暂时无法验证网址。可用手机切换到移动网络扫码测试。"
            if url:
                import segno

                qr = segno.make_qr(url)
                data["qr"] = ["".join(map(str, row)) for row in qr.matrix_iter()]
            print(json.dumps({kind: data}), file=self.channel, flush=True)

        error = ""
        try:
            if kind == "lan":
                await run_lan(self.server, self.app, self.port, report)
            else:
                await run_cloud(self.server, self.app, self.home, report)
        except ShareError as exc:
            error = str(exc)
        except TimeoutError:
            error = "Cloudflare 连接超时，请检查网络后重试。"
        except Exception:
            traceback.print_exc()
            error = "无法开启局域网访问，请检查端口和网络。" if kind == "lan" else "无法创建通道，请查看运行日志。"
        return error

    async def close(self):
        for kind in self.tasks:
            self.command("stop-" + kind)
        await asyncio.gather(*self.tasks.values(), return_exceptions=True)
