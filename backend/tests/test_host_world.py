import json
import os
from contextlib import asynccontextmanager

import pytest
from fastapi import HTTPException

from backend.routers import table_host as host
from backend.services import host_media, host_output
from backend.services.host_world import World, display
from backend.tests.test_table_data import client as client, save
from backend.tests.test_table_host import game as game, structured


def schedule(ref="leave", after=15):
    return dict(ref=ref, after=after, npc="guard", place="北桥", note="守卫秘密转移档案到北桥")


def thread(ref="promise", **args):
    return {**dict(ref=ref, scene="", keyword="", after=0, event="", note="钥匙藏在码头的第三根柱下"), **args}


def test_clock_and_locked_actions():
    assert display("23:40", 30) == "第2天 00:10"
    assert display("次日 23:20", 50) == "第3天 00:10"
    assert display("1928-02-28 23:00", 60) == "1928-02-29 00:00"
    assert display("黄昏", 20) == "黄昏（+20分钟）"
    world = World({}, {}, {"clues": []}, 1, "")
    for minutes in (False, -1, 0, 1.5):
        assert "error" in world.act("advance_time", minutes=minutes, start="")
    assert "error" in world.act("advance_time", minutes=0, start="25:99")
    assert world.act("advance_time", minutes=0, start="23:40")["time"] == "23:40"
    assert "error" in world.act("advance_time", minutes=1, start="")


def test_schedule_order_conflicts_and_blocked_npc():
    private = {"npcs": {"guard": {"hp": 4}}}
    world = World(private, {}, {"clues": []}, 1, "")
    act = world.act
    assert "error" in act("schedule_event", **dict(schedule(), npc="unknown"))
    act("schedule_event", **dict(schedule("late", 30), place="车站"))
    act("schedule_event", **schedule())
    assert "error" in act("schedule_event", **schedule("same_time"))
    assert "error" in act("finish_event", ref="leave", action="resolve", result="提前")
    act("schedule_event", **schedule("cancelled", 50))
    act("finish_event", ref="cancelled", action="cancel", result="改期")
    act("advance_time", minutes=60, start="")
    assert private["npcs"]["guard"]["location"] == "车站"
    assert world.status("cancelled")["status"] == "cancelled"
    assert world.status("leave")["status"] == "due"
    assert act("finish_event", ref="leave", action="resolve", result="送达")["closed"] == 1
    assert "error" in act("finish_event", ref="leave", action="resolve", result="重复")
    private["combat"] = {"order": ["guard", "pc"]}
    world = World(private, {}, {"clues": []}, 3, "")
    world.act("schedule_event", **schedule("return"))
    world.act("advance_time", minutes=20, start="")
    assert world.status("return")["blocked"]
    assert private["npcs"]["guard"]["location"] == "车站"


def test_trigger_sources_and_private_copy():
    reply = {"clues": []}
    private = {}
    world = World(private, {}, reply, 1, "")
    for ref, condition in [("s", dict(scene="桥")), ("k", dict(keyword="钥匙")), ("t", dict(after=3)),
                           ("c", dict(keyword="挂锁")), ("manual", {})]:
        assert world.act("track_thread", **thread(ref, **condition))["status"] == "open"
    world = World(private, {}, reply, 3, "找钥匙")
    reply.update(scene="桥", clues=[dict(name="挂锁", text="旧锁")])
    world.act("advance_time", minutes=3, start="")
    assert all(world.status(ref)["triggered"] == 3 for ref in "sktc")
    assert world.status("manual")["status"] == "open"
    world.act("close_thread", ref="s", action="dropped", result="剧情分歧")
    assert "error" in world.act("track_thread", **thread("s"))
    assert world.act("world_archive", keyword="分歧", offset=0)["records"] == [world.status("s")]
    assert world.act("world_archive", keyword="未发生", offset=0)["records"] == []
    with pytest.raises(HTTPException):
        host_output.reject_private_copy({"text": thread()["note"]}, [], private)


def test_audio_channels_have_independent_catalog_and_stop():
    items = {"audio1": {"id": "one"}, "image1": {"id": "map"}}
    reply, stopped = {}, {}
    for action, off, key in [("play", "stop", "audio"), ("music", "stop_music", "music"),
                             ("effect", "stop_effect", "effect"), ("prompt", "stop_prompt", "prompt")]:
        assert "error" in host_media.cue(items, reply, action, "image1")
        assert "error" in host_media.cue({}, reply, action, "audio1")
        assert host_media.cue(items, reply, action, "audio1")["queued"]
        assert "error" in host_media.cue(items, reply, off, "")
        assert host_media.cue(items, stopped, off, "")["queued"]
        assert stopped["media"][key] is None and reply["media"][key] == "one"


def test_scheduled_recovery_and_private_reminders(game, monkeypatch):
    client, post, event, data = game
    calls = []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                ctx = json.loads(payload)
                calls.append(ctx["input"])
                if ctx["kind"] in ("query", "recap"):
                    assert "world" not in ctx and "keeper" not in ctx and "第三根柱" not in payload
                    return "你在钟楼。"
                if ctx["input"] == "等候":
                    await dispatch("remember_npc", dict(ref="guard", hp=6, dex=50, name="守卫", note="看守旧门"))
                    await dispatch("schedule_event", schedule())
                    await dispatch("track_thread", thread(event="leave"))
                    await dispatch("advance_time", dict(minutes=10, start="23:40"))
                elif ctx["input"] == "继续等":
                    assert ctx["world"]["minute"] == 10
                    due = await dispatch("advance_time", dict(minutes=20, start=""))
                    assert {r["status"] for r in due["records"]} == {"due", "triggered"}
                    await dispatch("finish_event", dict(ref="leave", action="resolve", result="已抵达"))
                else:
                    assert ctx["keeper"]["npcs"]["guard"]["location"] == "北桥"
                    rows = ctx["world"]["records"]
                    if ctx["input"] == "回收":
                        assert len(rows) == 1 and rows[0]["status"] == "triggered"
                        await dispatch("close_thread", dict(ref="promise", action="resolved", result="已兑现"))
                    else:
                        assert not rows
                        assert (await dispatch("world_status", dict(ref="promise")))["status"] == "resolved"
                        archive = await dispatch("world_archive", dict(keyword="兑现", offset=0))
                        assert archive["records"][0]["ref"] == "promise"
                return "钟声渐远。"
        yield Model()
    monkeypatch.setattr(host, "open_host", model)
    for text in ("等候", "场外", "继续等", "回收", "核对"):
        event(text, "query" if text == "场外" else "action")
        assert post("start").is_success
        answer = post("turn")
        assert answer.is_success and "第三根柱" not in answer.text and "北桥" not in answer.text
        if text == "继续等":
            assert answer.json()["time"] == "第2天 00:10"
            post("stop")
            assert post("start").is_success
            assert post("replay").json() == answer.json()
        event.accept(answer.json())
        post("stop")
    assert len(calls) == 5
    public = json.dumps(client.get("/table/library").json(), ensure_ascii=False)
    assert "第三根柱" not in public and "北桥" not in public


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_live_channels_and_clock(game):
    client, post, event, data = game
    module = client.get("/table/library").json()["modules"][0]
    module["resources"] = [dict(kind="audio", id=key, title=name) for key, name in (
        ("rain", "环境雨声"), ("score", "背景乐"), ("door", "开门效果音"), ("bell", "提示铃"))]
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3
    assert post("start", allow_audio=True).is_success
    event("现在从23:50开始，等候15分钟。请用游戏时钟记录。"
          "本轮请同时播放目录里的环境雨声和背景乐，单次播放开门效果音和提示铃，各用对应的通道。")
    answer = post("turn")
    assert answer.is_success
    assert answer.json()["time"] == "第2天 00:05"
    assert answer.json()["media"] == dict(audio="rain", music="score", effect="door", prompt="bell")
    post("stop")
    assert post("start").is_success
    assert post("replay").json()["media"] == {}
