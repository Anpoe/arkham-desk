"""Explicitly configured local MCP client entry point. Discovery never opens a window."""
import asyncio
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from uuid import uuid4

from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
sys.path.append(str(BASE.parent / "backend" / "services"))
import desk_protocol
from host_mcp import PairingExpired, forward

PORT = 19481


def open_game(key):
    url = f"http://127.0.0.1:{PORT}/play#request={key}"
    if sys.platform == "win32":
        os.startfile(url)
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", url],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class Connection:
    def __init__(self):
        self.token = secrets.token_urlsafe(32)
        self.started = False
        self.auto_host = False
        self.lock = asyncio.Lock()

    async def rpc(self, method, params):
        token = self.token
        try:
            reply = await asyncio.to_thread(forward, PORT, token,
                                            dict(jsonrpc="2.0", id=1, method=method, params=params))
        except PairingExpired:
            # A late response from an old request must not invalidate a new pairing.
            if method == "tools/call" and self.started and token == self.token:
                self.started = self.auto_host = False
                self.token = secrets.token_urlsafe(32)
            raise
        if "result" not in reply:
            raise ValueError
        return reply["result"]

    async def connect(self):
        key = uuid4()
        path = desk_protocol.ticket(key)
        path.parent.mkdir(mode=0o700, exist_ok=True)
        digest = hashlib.sha256(("Bearer " + self.token).encode()).hexdigest()
        with path.open("x", encoding="ascii") as ticket:
            ticket.write(digest)
        try:
            try:
                tools = await self.rpc("tools/list", {})
                if any(t["name"] == "arkham_start_game" for t in tools["tools"]):
                    self.started = True
                    return
            except (ValueError, OSError, http.client.HTTPException):
                pass
            for tick in range(340):
                if tick == 20 and path.exists() and not path.with_suffix(".seen").exists():
                    open_game(key)
                await asyncio.sleep(0.25)
                if not path.exists():
                    tools = await self.rpc("tools/list", {})
                    if any(t["name"] == "arkham_start_game" for t in tools["tools"]):
                        self.started = True
                        return
                    break
            raise ValueError
        finally:
            path.unlink(missing_ok=True)
            path.with_suffix(".seen").unlink(missing_ok=True)


def server(connection):

    async def listing(ctx, params):
        return types.ListToolsResult.model_validate(
            {"tools": desk_protocol.definitions() + desk_protocol.host_definitions()})

    async def call(ctx, params):
        try:
            async with connection.lock:
                if not connection.started:
                    if params.name not in desk_protocol.COMMANDS:
                        raise ValueError
                    desk_protocol.COMMANDS[params.name][0].model_validate(params.arguments or {})
                    await connection.connect()
            value = await connection.rpc("tools/call", dict(name=params.name, arguments=params.arguments or {}))
            result = types.CallToolResult.model_validate(value)
            if params.name in ("arkham_start_game", "arkham_resume_game") and not result.is_error:
                connection.auto_host = json.loads(result.content[0].text).get("auto_host") is True
            return result
        except PairingExpired:
            return types.CallToolResult(isError=True, content=[types.TextContent(
                type="text", text="ARKHAM 连接已失效，本次操作未执行。若仍获授权，请重新查询工作台或备团库以建立新连接，再核对记录。")])
        except (ValueError, OSError, http.client.HTTPException):
            return types.CallToolResult(isError=True, content=[types.TextContent(
                type="text", text="请检查参数、本机 ARKHAM 版本、管理员登录和连接状态。连接中断时先核对存档。")])

    return Server("arkham-desk", on_list_tools=listing, on_call_tool=call,
                  instructions="仅在用户要求时建卡或开团。管理功能用 arkham_manage 先列出操作再读取 schema。VTT 用 arkham_vtt，配图用 arkham_artwork，资料库与战役用 arkham_workspace，故事集用 arkham_stories，备团用 arkham_preparation 先 schema、locate，templates 读分类。首次完整备团用 unified=true。已备模组查 arkham_scene_library 后只按指令 propose。世界记录、探索地图、道具配图和存档核验用 arkham_table。随机表库、备团试抽及战役暗掷用 arkham_table 的 random_tables，先查 schema。auto_host=true 时由程序自动主持，主持进度查询 arkham_status。手动模式开团后循环 arkham_wait，遵循当轮 instructions，"
                  "使用 arkham_action 与 arkham_finish，剧情只在跑团桌展示。撤权后停止。"
                  "备团按 workflow.next 操作。mustStop 时先等待。开团回执只表示已建档，"
                  "另获玩家主持授权后，用 arkham_resume_game 传 prepared_task 和 branch 接手专属存档。")


async def main():
    connection = Connection()
    app = server(connection)
    try:
        async with stdio_server() as (read, write):
            await app.run(read, write, app.create_initialization_options())
    finally:
        if connection.started and not connection.auto_host:
            try:
                await connection.rpc("tools/call", dict(name="arkham_disconnect", arguments={}))
            except (OSError, ValueError, http.client.HTTPException):
                pass


if __name__ == "__main__":
    asyncio.run(main())
