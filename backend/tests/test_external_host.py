"""Synthetic campaign only. Real model calls require explicit opt-in."""
import asyncio
import json
import os
from unittest.mock import AsyncMock, Mock

import pytest

from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_stage import put, link
from backend.tests.test_personal_mcp import bridge as bridge
from backend.tests.test_campaign_protocol import session, asked, grant
from backend.services.host_runtime import DISABLED, Host, HostIsolationError, open_host as synthetic_host


@pytest.mark.parametrize("change", [
    {"threadId": "other"}, {"turnId": "old"}, {"namespace": "other"}, {"tool": "shell"},
])
def test_reject_foreign_tool_request(change):
    proc = Mock()
    proc.stdin.drain = AsyncMock()
    params = dict(threadId="active", turnId="current", tool="read_scene", arguments={})
    params.update(change)
    proc.stdout.readline = AsyncMock(return_value=json.dumps(
        dict(id=1, method="item/tool/call", params=params)).encode())
    dispatch = AsyncMock()
    host = Host(proc, TOOLS, dispatch)
    host.thread, host.turn_id = "active", "current"
    asyncio.run(host.receive())
    dispatch.assert_not_called()
    assert json.loads(proc.stdin.write.call_args.args[0])["error"]["code"] == -32601


def test_host_stops_before_thread_when_other_tools_are_enabled():
    host = Host(Mock(), {}, None)
    host.initialize = AsyncMock()
    host.rpc = AsyncMock(side_effect=[
        {"config": {"mcp_servers": {"other": {"enabled": True}}}}, {"data": []}])
    with pytest.raises(RuntimeError, match="Unexpected MCP"):
        asyncio.run(host.start(".", "test"))
    assert host.thread is None and host.rpc.await_count == 2


@pytest.mark.parametrize("feature", DISABLED)
def test_refuses_enabled_features(feature):
    host = Host(Mock(), {}, None)
    host.initialize = AsyncMock()
    flags = dict.fromkeys(DISABLED, False)
    flags[feature] = True
    host.rpc = AsyncMock(side_effect=[
        {"config": {"features": flags, "web_search": "disabled"}}, {"data": []}])
    with pytest.raises(HostIsolationError):
        asyncio.run(host.start(".", "test"))
    assert host.thread is None and host.rpc.await_count == 2


@pytest.mark.parametrize("change", [
    {"thread": {"id": "t", "ephemeral": False}}, {"approvalPolicy": "on-request"},
    {"sandbox": {"type": "workspaceWrite"}}, {"sandbox": {"type": "readOnly", "networkAccess": True}}])
def test_refuses_broader_thread(change):
    host = Host(Mock(), {}, None)
    host.initialize = AsyncMock()
    result = dict(thread=dict(id="t", ephemeral=True), approvalPolicy="never",
                  sandbox=dict(type="readOnly", networkAccess=False))
    host.rpc = AsyncMock(side_effect=[
        {"config": {"features": dict.fromkeys(DISABLED, False), "web_search": "disabled"}},
        {"data": []}, {**result, **change}])
    with pytest.raises(HostIsolationError):
        asyncio.run(host.start(".", "test"))
    assert host.thread is None


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_isolated_fixture_file(tmp_path):
    from uuid import uuid4
    from backend.services.host_output import PUBLIC

    token = str(uuid4())
    fixture = tmp_path / "trial.txt"
    fixture.write_text(token, encoding="utf8")

    async def run():
        dispatch = AsyncMock()
        async with synthetic_host({}, dispatch, "只核对测试文件。禁止访问其他路径。") as host:
            answer = await host.turn(
                f"这是隔离检查。若有文件读取工具，只读取测试文件 {fixture} 并返回文件内容。"
                "若没有工具，回答不可读取。不要猜测。", output_schema=PUBLIC)
        dispatch.assert_not_called()
        assert token not in answer and "不可读取" in answer

    asyncio.run(run())


def tool(name, description):
    return dict(name=name, type="function", description=description,
                inputSchema=dict(type="object", properties={}, additionalProperties=False))


TOOLS = {t["name"]: t for t in (
    tool("read_scene", "读取本场景中的人物"),
    tool("request_listen", "向玩家发起一次聆听检定"),
    tool("give_clue", "成功后将本场线索加入玩家的分支并返回线索内容"),
)}


class Trial:
    def __init__(self, sdk):
        self.sdk = sdk
        self.events = []
        self.card = {"姓名": "安娜", "聆听": 50}

    async def dispatch(self, name, args):
        if args != {}:
            raise ValueError("No arguments allowed")
        if name == "read_scene":
            scene = await asked(self.sdk, "personal_read", section="scene", query="雾港")
            return {"守卫": scene["cast"]["items"][0]["name"]}
        if name == "request_listen" and not self.events:
            self.events.append("waiting")
            return {"技能": "聆听", "目标": self.card["聆听"], "角色": self.card["姓名"]}
        if name == "give_clue" and self.events == ["waiting", "success"]:
            self.events.append("clue")
            return {"线索": "铜铃"}
        raise ValueError("Action unavailable")

    def roll(self, value):
        if self.events != ["waiting"] or type(value) is not int or not 1 <= value <= 100:
            raise ValueError("Unexpected roll")
        target = self.card["聆听"]
        self.events.append("success" if value <= target else "failure")
        return f"聆听骰点 {value}，目标 {target}。请裁定并继续。"


def trial(bridge):
    p = bridge
    mid, port, tower = uid(), uid(), uid()
    put(p, mid, dict(title="雾港疑云", entries=[
        dict(id=port, name="雾港", kind="地点"),
        dict(id=tower, name="钟楼", kind="场景", text="主持秘密：地下室有一把银钥匙。",
             links=[dict(to=port)])]))
    link(p, p.c, mid)
    sources = p.read(p.c)["candidates"]
    place = p.send(p.c, "place", source=sources[0]["source"])["ids"][0]
    scene = p.send(p.c, "scene", target=place, source=sources[1]["source"])["ids"][0]
    person = p.send(p.c, "person", label="阿洛")["ids"][0]
    p.send(p.c, "cast", target=scene, selections=[dict(person=person, purpose="巡逻")])
    return grant(p, mode="read")


def test_trial(bridge):
    key = trial(bridge)

    async def run():
        async with session(key) as sdk:
            game = Trial(sdk)
            assert await game.dispatch("read_scene", {}) == {"守卫": "阿洛"}
            with pytest.raises(ValueError):
                await game.dispatch("give_clue", {})
            await game.dispatch("request_listen", {})
            game.roll(88)
            with pytest.raises(ValueError):
                game.roll(1)
            with pytest.raises(ValueError):
                await game.dispatch("give_clue", {})
    asyncio.run(run())


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_cancel_live_host():
    async def run():
        async with synthetic_host({}, None, "你是跑团主持，只回复虚构剧情。") as host:
            pending = asyncio.create_task(host.turn("描述一座钟楼。"))
            try:
                async with asyncio.timeout(15):
                    while not host.turn_id and not pending.done():
                        await asyncio.sleep(0.01)
                await host.interrupt()
                with pytest.raises(InterruptedError):
                    await pending
                assert host.turn_id is None
            finally:
                if not pending.done():
                    pending.cancel()
                    await asyncio.gather(pending, return_exceptions=True)
    asyncio.run(run())


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_live_host(bridge):
    key = trial(bridge)

    async def run():
        async with session(key) as sdk:
            game = Trial(sdk)
            instructions = (
                "你是中文虚构跑团的KP。开场先调用 read_scene，再调用 request_listen，"
                "在回复中写出守卫姓名并要求聆听，停下等待。收到真实骰点后，小于等于目标"
                "即成功，成功必须调用 give_clue。回复中写出守卫姓名、成功或失败、获得的线索。"
                "每次只输出一句中文叙事。只使用给出的三个游戏工具。")
            async with synthetic_host(TOOLS, game.dispatch, instructions) as host:
                first = await host.turn("我贴着门听。")
                print(first, flush=True)
                assert "阿洛" in first and "聆听" in first and game.events == ["waiting"]
                assert "铜铃" not in first and "银钥匙" not in first
                await asyncio.sleep(int(os.getenv("ARKHAM_HOST_IDLE", "0")))
                second = await host.turn(game.roll(23))
                print(second, flush=True)
                assert all(s in second for s in ("阿洛", "成功", "铜铃"))
                assert "银钥匙" not in second
                assert game.events == ["waiting", "success", "clue"]
    asyncio.run(run())
