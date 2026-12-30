import json
from contextlib import asynccontextmanager, contextmanager
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from backend.routers import table_host as host
from backend.services import host_oracle as oracle, host_output
from backend.services.host_world import World
from backend.tests.test_table_data import client as client
from backend.tests.test_table_host import game as game, structured

FACT = dict(kind="地点", subject="钟楼", slot="存在后门", ref="tower_door", question="钟楼是否有后门？", basis="钟楼背面紧邻货运巷道",
            probability=25, temporary=False, change="")


class Journal:
    def __init__(self):
        self.rolls = {}

    @contextmanager
    def pending_rolls(self):
        yield self.rolls


def test_temporary_requires_new_turn_time_and_reason(monkeypatch):
    values = iter([25, 24])
    monkeypatch.setattr(oracle, "secrets", SimpleNamespace(randbelow=lambda n: next(values)))
    private = {}
    world = World(private, {}, {"clues": []}, 1, "")
    fact = dict(FACT, kind="人物", subject="守卫", slot="睡着", ref="guard_asleep", question="守卫是否睡着？", temporary=True)
    change = dict(fact, change="守卫已连续值勤两小时")
    assert "error" in oracle.resolve(world, Journal(), **change)
    assert not oracle.resolve(world, Journal(), **fact)["answer"]
    assert "error" in oracle.resolve(World(private, {}, {"clues": []}, 2, ""), Journal(), **change)
    world.act("advance_time", minutes=120, start="")
    assert "error" in oracle.resolve(world, Journal(), **change)
    later = World(private, {}, {"clues": []}, 3, "")
    assert oracle.resolve(later, Journal(), **fact)["reused"]
    assert oracle.resolve(later, Journal(), **change)["answer"]
    result = later.act("recall_world", keyword="守卫")
    assert [r["value"] for r in result["history"]] == ["否", "是"]
    assert result["current"] == result["history"][-1:]


def test_invalid_and_private():
    assert "oracle" in host.DND_TOOLS and "recall_world" in host.TOOLS
    world = World({}, {}, {"clues": []}, 1, "")
    for bad in [dict(probability=30), dict(probability=10.0), dict(question="？"), dict(ref=[]),
                dict(basis=""), dict(temporary=1), dict(change=False)]:
        assert "error" in oracle.resolve(world, Journal(), **dict(FACT, **bad))
    oracle.resolve(world, Journal(), **FACT)
    with pytest.raises(HTTPException):
        host_output.reject_private_copy(FACT["basis"], [], world.private)


def test_private_retry_and_reload(game, monkeypatch):
    client, post, event, data = game
    draws = []
    monkeypatch.setattr(oracle, "secrets", SimpleNamespace(randbelow=lambda n: draws.append(n) or 24))
    attempts = []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                ctx = json.loads(payload)
                if ctx["kind"] in ("query", "recap"):
                    assert "oracleFacts" not in ctx and FACT["basis"] not in payload
                    return "你还在钟楼。"
                assert "recall_world" in instructions
                if ctx["input"] == "观察":
                    args = dict(FACT, probability=90) if attempts else FACT
                    result = await dispatch("oracle", args)
                    assert result["answer"] and result["roll"] == result["probability"] == 25
                    attempts.append(result)
                    if len(attempts) == 1:
                        raise ConnectionError("lost")
                else:
                    assert ctx["memories"][0]["oracle"] == attempts[0] and "oracleFacts" not in ctx
                    assert (await dispatch("recall_world", dict(keyword="钟楼")))["current"] == ctx["memories"]
                    for changed in [dict(question="后面还有入口吗？"), dict(ref="other", question="钟楼是否有后门?")]:
                        assert await dispatch("oracle", dict(FACT, **changed)) == dict(attempts[0], reused=True)
                    assert "error" in await dispatch("oracle", dict(FACT, temporary=True, change="天亮了"))
                return "钟声响起。"
        yield Model()

    monkeypatch.setattr(host, "open_host", model)
    for text, kind in [("观察", "action"), ("在哪", "query"), ("继续", "action")]:
        event(text, kind)
        assert post("start").is_success
        if text == "观察":
            assert post("turn").status_code == 503
            assert post("start").is_success
        answer = post("turn")
        assert answer.is_success, answer.text
        assert "tower_door" not in answer.text and FACT["basis"] not in answer.text
        event.accept(answer.json())
        post("stop")
    assert draws == [100]
    assert "tower_door" not in client.get("/table/library").text


def test_shared_correction_alias_conflict_and_visibility():
    from backend.routers.table_world import project

    private = {}
    world = World(private, {}, {"clues": []}, 1, "")
    journal = Journal()
    args = dict(kind="地点", subject="钟楼", slot="存在后门", basis="查阅平面图", value="未知")
    world.act("record_world", view="传闻", **args)
    result = oracle.resolve(world, journal, **FACT)
    assert "roll" in result and "oracleFacts" not in private
    assert not project(world, False, {})["rows"]
    assert not world.act("npc_view", subject="钟楼")["perspective"]
    assert "error" in world.act("record_world", view="事实", **args)
    corrected = world.act("record_world", view="事实", **dict(args, value="后门已拆除"), correction="核对改建记录")
    assert world.act("recall_world", keyword="tower_door")["current"] == [corrected]
    for changes in [dict(ref="another", question="此处有后门吗？"), dict(slot="后门是否存在")]:
        assert oracle.resolve(world, None, **dict(FACT, **changes))["fact"] == corrected
    world.act("record_world", view="事实", **dict(args, slot="封锁", value="已解除"))
    assert "error" in oracle.resolve(world, None, **dict(FACT, slot="封锁"))
    assert "error" in oracle.resolve(world, None, **dict(FACT, subject="车站"))
    assert "error" in oracle.resolve(world, None, **dict(FACT, change="已过一夜"))
    assert len(private["memories"]) == 4


def test_legacy_import_and_pending_identity():
    journal = Journal()
    first = World({}, {}, {"clues": []}, 1, "")
    result = oracle.resolve(first, journal, **FACT)
    retry = World({}, {}, {"clues": []}, 1, "")
    assert "error" in oracle.resolve(retry, journal, **dict(FACT, subject="车站"))
    assert not retry.private.get("memories")
    legacy = dict(result)
    legacy.pop("identity")
    state = {"oracleFacts": [legacy]}
    for turn in (2, 3):
        loaded = World(state, {}, {"clues": []}, turn, "")
        assert "oracleFacts" not in state and len(state["memories"]) == 1
        assert oracle.resolve(loaded, None, **FACT) == dict(legacy, reused=True)
        assert loaded.act("recall_world", keyword="钟楼")["current"][0]["oracle"] == legacy


def test_context_budget_does_not_discard_history():
    from backend.services import world_memory

    world = World({}, {}, {"clues": []}, 1, "")
    for i in range(50):
        world.act("record_world", kind="地点", subject="钟楼", slot=f"地点{i}",
                  view="事实", value="旧" * 350, basis="现场")
    recent = world_memory.relevant(world.private, "重返钟楼")
    assert len(json.dumps(recent, ensure_ascii=False)) <= 8000
    assert recent[-1]["slot"] == "地点49"
    assert world.act("recall_world", keyword="地点0")["current"][0]["slot"] == "地点0"
