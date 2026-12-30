"""Exercise the real SDK and the desktop command handler without opening windows."""
import asyncio
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
from unittest.mock import Mock

import pytest
from mcp import ClientSession
from mcp.shared.memory import create_client_server_memory_streams

from desktop.host_launch import play_command, play_path, server
from backend.services.host_runtime import Host, host_environment, launch_args, shutdown


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_DISCOVERY") != "1", reason="requires local Codex CLI")
def test_codex_discovery(tmp_path):
    # Capture the final executable call without starting the user's desktop.
    exe = tmp_path / "ARKHAM.exe"
    exe.touch()
    entry = Path(__file__).resolve().parents[2] / "desktop/host_launch.py"

    async def run():
        args = await launch_args(tmp_path)
        capture = tmp_path / "request.json"
        harness = """
import asyncio, json, runpy, sys, types
from pathlib import Path
main = runpy.run_path(sys.argv[1])["main"]
def capture(argv, **kwargs):
    Path(sys.argv[3]).write_text(json.dumps(argv), encoding="utf8")
main.__globals__["subprocess"] = types.SimpleNamespace(DEVNULL=-3, Popen=capture)
asyncio.run(main(Path(sys.argv[2])))
"""
        options = json.dumps(["-I", "-B", "-c", harness, str(entry), str(exe), str(capture)])
        args.extend(["-c", "mcp_servers.arkham_launch={command=" + json.dumps(sys.executable)
                     + ",args=" + options + "}"])
        proc = await asyncio.create_subprocess_exec(
            *args, cwd=tmp_path, env=host_environment(), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL, limit=4194304,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            host = Host(proc, {}, None)
            async with asyncio.timeout(30):
                await host.initialize()
                while True:
                    status = await host.rpc("mcpServerStatus/list")
                    entries = [s for s in status["data"] if s["name"] == "arkham_launch"]
                    if entries and entries[0]["tools"]:
                        assert list(entries[0]["tools"]) == ["open_arkham_game"]
                        break
                    await asyncio.sleep(0.25)
                thread = await host.rpc("thread/start", cwd=str(tmp_path), ephemeral=True,
                                        environments=[], sandbox="read-only", approvalPolicy="never")
                for intent in ("new", "resume"):
                    answer = await host.rpc("mcpServer/tool/call", server="arkham_launch",
                                            threadId=thread["thread"]["id"], tool="open_arkham_game",
                                            arguments=dict(intent=intent, title="钟楼"))
                    assert not answer.get("isError") and "钟楼" not in json.dumps(answer, ensure_ascii=False)
                    assert json.loads(capture.read_text("utf8")) == [
                        str(exe), "--background", "--" + play_command(intent, "钟楼")]
        finally:
            await shutdown(proc)
    asyncio.run(run())


def launch_request(title, intent="resume"):
    commands = []
    app = server(commands.append)

    async def run():
        async with create_client_server_memory_streams() as (client, service):
            task = asyncio.create_task(app.run(*service, app.create_initialization_options()))
            try:
                async with ClientSession(*client) as sdk:
                    await sdk.initialize()
                    assert [t.name for t in (await sdk.list_tools()).tools] == ["open_arkham_game"]
                    args = {"intent": intent, "title": title}
                    result = await sdk.call_tool("open_arkham_game", args)
                    assert not result.is_error
                    assert title not in result.content[0].text
                    for invalid in (dict(args, title="a\nstop"), dict(args, intent="stop"),
                                    dict(args, extra="text"), dict(args, title=" ")):
                        assert (await sdk.call_tool("open_arkham_game", invalid)).is_error
            finally:
                await client[1].aclose()
                await asyncio.wait_for(task, 5)
    asyncio.run(run())
    assert len(commands) == 1
    return play_path(commands[0])


def test_launch_tool():
    assert launch_request("雾港 & ?#1") == "/play#resume=%E9%9B%BE%E6%B8%AF%20%26%20%3F%231"
    assert launch_request("雾港", "new") == "/play#new=%E9%9B%BE%E6%B8%AF"


@pytest.mark.parametrize("command", ["play:new:ff", "play:new:0a", "play:new:aa\nstop",
                                     "play:resume:0", "play:stop:41", "play:new:" + "61" * 129])
def test_reject_invalid_launch(command):
    with pytest.raises(ValueError):
        play_path(command)


def test_desktop_routes(tmp_path, monkeypatch):
    root = Path(__file__).resolve().parents[2]
    monkeypatch.chdir(root)
    monkeypatch.setattr(sys, "argv", ["manager.py", str(tmp_path), sys.executable, "--smoke"])
    monkeypatch.setattr(sys, "path", list(sys.path))
    spec = importlib.util.spec_from_file_location("panel_test", root / "desktop/manager.py")
    panel = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(panel)
    panel.open_path = Mock()
    manager = panel.Manager()
    manager.start = Mock()
    cmd = play_command("new", "A&B")
    manager.action(cmd)
    manager.start.assert_called_once_with("/play#new=A%26B")
    manager.proc = Mock()
    manager.state["phase"] = "starting"
    manager.action(cmd)
    assert manager.pending_open == "/play#new=A%26B"
    panel.open_path.assert_not_called()
    manager.state["phase"] = "running"
    manager.action(play_command("resume", "B"))
    manager.action(play_command("resume", "B"))
    panel.open_path.assert_called_once_with(panel.URL + "/play#resume=B")
    manager.action(play_command("new", "B"))
    assert panel.open_path.call_count == 2
