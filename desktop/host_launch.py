"""Local stdio MCP entry point. It can request navigation, never read saves."""
import asyncio
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import quote


def play_command(intent, title):
    if intent not in ("resume", "new") or not isinstance(title, str):
        raise ValueError("Invalid play request")
    if not 1 <= len(title.strip()) <= 128 or not title.isprintable():
        raise ValueError("Invalid title")
    return f"play:{intent}:{title.strip().encode('utf-8').hex()}"


def play_path(command):
    match = re.fullmatch(r"play:(resume|new):([0-9a-f]{2,1024})", command)
    if not match:
        raise ValueError("Invalid play command")
    intent, encoded = match.groups()
    title = bytes.fromhex(encoded).decode("utf-8")
    if command != play_command(intent, title):
        raise ValueError("Invalid play command")
    # Keep the title out of HTTP requests and access logs.
    return f"/play#{intent}={quote(title, safe='')}"


def server(launch):
    from mcp import types
    from mcp.server.lowlevel import Server

    async def tools(ctx, params):
        return types.ListToolsResult.model_validate({"tools": [{
            "name": "open_arkham_game",
            "description": "仅在用户明确要求开团或续跑时调用。只传模组名或存档名，不传聊天记录。"
                           "交给 Arkham Desk 后停止，玩家在程序内完成选择和授权。",
            "inputSchema": {
                "type": "object", "additionalProperties": False, "required": ["intent", "title"],
                "properties": {"intent": {"type": "string", "enum": ["new", "resume"]},
                               "title": {"type": "string", "minLength": 1, "maxLength": 128}},
            },
        }]})

    async def call(ctx, params):
        args = params.arguments or {}
        try:
            if params.name != "open_arkham_game" or set(args) != {"intent", "title"}:
                raise ValueError("Invalid request")
            launch(play_command(**args))
        except (ValueError, OSError):
            message, error = "无法打开，请检查名称和 Arkham Desk 安装位置。", True
        else:
            message, error = "已发出打开请求，请在 Arkham Desk 核对存档。", False
        return types.CallToolResult.model_validate({
            "content": [{"type": "text", "text": message}], "isError": error})

    return Server("arkham-launch", on_list_tools=tools, on_call_tool=call)


async def main(exe):
    from mcp.server.stdio import stdio_server

    if not exe.is_absolute() or not exe.is_file() or exe.name.lower() not in ("arkham.exe", "arkham"):
        raise ValueError("Expected an absolute Arkham Desk executable path")

    def launch(command):
        subprocess.Popen([str(exe), "--background", "--" + command],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    app = server(launch)
    async with stdio_server() as (read, write):
        await app.run(read, write, app.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1])))
