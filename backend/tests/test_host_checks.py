import json
from contextlib import asynccontextmanager

import pytest
from fastapi import HTTPException

from backend.routers import table_host as host
from backend.services import host_checks as checks, host_output
from backend.tests.test_table_data import client as client, save
from backend.tests.test_table_host import game as game


def test_d20():
    actor = dict(id="pc", stats={"力量": 9}, link=dict(id="a"))
    check = checks.request("dnd", actor["stats"], "力量", 19)
    bound = checks.bind(check, "event", actor, "dnd")
    turn = dict(hostCheck=bound, speaker="掷骰", hostDice=[20],
                text="力量 · 属性检定 · D20 20 − 1 = 19 / DC 19 · 成功")
    assert checks.evaluate("dnd", actor, bound, turn)["passed"]
    assert checks.request("dnd", {"力量": 8, "力量调整值": 0}, "力量", 12)["modifier"] == 0
    assert not checks.request("dnd", {"HP": 10}, "HP", 12)
    assert not checks.request("dnd", actor["stats"], "力量", True)
    actor["link"]["id"] = "b"
    with pytest.raises(HTTPException):
        checks.evaluate("dnd", actor, bound, turn)


@pytest.mark.parametrize("system,edge,dice,text,passed", [
    ("coc", 2, [0, 20, 90, 0], "聆听 · 普通检定（技能 50） · D100 奖励2 · 100 / 20 / 90 → 20 / 目标 50 · 困难成功", True),
    ("coc", -1, [0, 20, 0], "聆听 · 普通检定（技能 50） · D100 惩罚1 · 100 / 20 → 100 / 目标 50 · 大失败", False),
    ("dnd", 1, [7, 15], "力量 · 属性检定 · D20 优势 7 / 15 → 15 + 2 = 17 / DC 13 · 成功", True),
    ("dnd", -1, [7, 15], "力量 · 属性检定 · D20 劣势 7 / 15 → 7 + 2 = 9 / DC 13 · 失败", False),
])
def test_modified_check(system, edge, dice, text, passed):
    actor = dict(id="pc", stats={"力量": 14, "聆听": 50})
    skill, dc = ("聆听", 1) if system == "coc" else ("力量", 13)
    request = checks.request(system, actor["stats"], skill, dc, edge)
    bound = checks.bind(request, "e", actor, system)
    turn = dict(hostCheck=bound, speaker="掷骰", hostDice=dice, text=text)
    assert checks.evaluate(system, actor, bound, turn)["passed"] is passed
    with pytest.raises(HTTPException):
        checks.evaluate(system, actor, bound, dict(turn, hostDice=dice[:-1]))
    assert not checks.request(system, actor["stats"], skill, dc, 3)


def test_cast_links_and_order():
    rows = [dict(id="later", kind="场景", name="终点", order=2),
            dict(id="first", kind="场景", name="入口", order=1,
                 links=[dict(to="guard", label="驻守")]),
            dict(id="guard", kind="人物", name="守卫", secret=True),
            dict(id="other", kind="人物", name="守卫", links=[dict(to="first", label="曾来过")])]
    ctx = host.host_context.scene_context(dict(entries=rows), "序章")
    assert ctx["index"] == 2 and [p["index"] for p in ctx["cast"]] == [3, 4]
    assert host.host_context.scene_context(dict(entries=rows), "终点")["cast"] == []
    rows[0]["name"] = "入口"
    assert host.host_context.scene_context(dict(entries=rows), "入口") == dict(matches=[1, 2], cast=[])


def test_inflight_revoke_and_stale_panel(game, monkeypatch):
    import asyncio
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from uuid import uuid4

    client, post, event, data = game
    ready = Event()

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                ready.set()
                await asyncio.sleep(8)
                return json.dumps(dict(narration="过期回应", dialogue=[], memo=""))
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)
    first = post("start").json()
    event("继续")
    with ThreadPoolExecutor(1) as pool:
        waiting = pool.submit(post, "turn")
        assert ready.wait(4)
        assert post("inspect").json() == {"status": "waiting"}
        assert post("turn").status_code == 409
        revoke = dict(branch="s", grant=first["grant"])
        assert client.post("/table/host/revoke", json=revoke).is_success
        assert waiting.result(4).status_code == 409
    assert client.get("/table/host").json()["active"] == []
    data["token"] = str(uuid4())
    assert post("start").is_success
    assert client.post("/table/host/revoke", json=revoke).status_code == 409
    assert len(client.get("/table/host").json()["active"]) == 1
    assert "过期回应" not in client.get("/table/library").text


def test_ruling_needs_public_source(game, monkeypatch):
    _, post, event, _ = game

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                args = dict(decision="雨声干扰，增加一枚惩罚骰", basis="private-note")
                assert "error" in await dispatch("record_ruling", args)
                args["basis"] = "雨声算干扰"
                assert (await dispatch("record_ruling", args))["source"] == 2
                assert "error" in await dispatch("record_ruling", args)
                await dispatch("request_modified_check", dict(skill="聆听", difficulty=1, edge=-1))
                return json.dumps(dict(narration="请掷骰。", dialogue=[], memo=""))
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("我们约好雨声算干扰，我试着听门内的声音。")
    answer = post("turn").json()
    assert answer["ruling"]["basis"] == "雨声算干扰" and answer["check"]["edge"] == -1


@pytest.mark.parametrize("dice,level,total,outcome,passed", [
    ([0, 0], 1, 100, "大失败", False), ([0, 1], 5, 1, "大成功", True),
    ([20, 6], 2, 26, "普通成功（未通过）", False), ([50, 1], 1, 51, "失败", False),
    ([10, 0], 5, 10, "极难成功", True)])
def test_percentile(dice, level, total, outcome, passed):
    actor = dict(id="pc", stats={"聆听": 50})
    bound = checks.bind(checks.request("coc", actor["stats"], "聆听", level), "e", actor, "coc")
    label = {1: "普通", 2: "困难", 5: "极难"}[level]
    text = f"聆听 · {label}检定（技能 50） · D100 {total} / 目标 {50 // level} · {outcome}"
    turn = dict(hostCheck=bound, speaker="掷骰", hostDice=dice, text=text)
    assert checks.evaluate("coc", actor, bound, turn)["passed"] == passed
    for change in [dict(text=text + "成功"), dict(hostDice=[1, 9]), dict(hostDice=[False, 1]),
                   dict(hostCheck=dict(bound, requestId="another")), dict(speaker="玩家")]:
        with pytest.raises(HTTPException):
            checks.evaluate("coc", actor, bound, dict(turn, **change))
    actor["stats"]["聆听"] = 49
    with pytest.raises(HTTPException):
        checks.evaluate("coc", actor, bound, turn)


def test_unrequested_roll(game):
    _, post, event, _ = game
    assert post("start").is_success
    event("聆听 · 普通检定（技能 50） · D100 23 / 目标 50 · 困难成功", "roll")
    assert post("turn").status_code == 409


def test_duplicate_event_in_log(game):
    client, post, event, data = game
    event("观察")
    doc = client.get("/table/library").json()["sessions"][0]
    doc["turns"].append(doc["turns"][-1])
    assert save(client, data["revision"], "sessions", "s", doc).is_success
    data["revision"] += 1
    assert post("start").is_success
    assert post("turn").status_code == 409


def test_replaced_sheet_requires_fresh_grant(game):
    client, post, event, data = game
    assert post("start").is_success
    event("继续")
    doc = client.get("/table/library").json()["sessions"][0]
    doc["state"]["actors"][0]["link"] = {"id": "replacement"}
    assert save(client, data["revision"], "sessions", "s", doc).is_success
    data["revision"] += 1
    assert post("turn").status_code == 409
    assert client.get("/table/host").json()["active"] == []


def test_depleted_module_and_empty_stats_do_not_start(game):
    client, post, _, data = game
    snap = client.get("/table/library").json()
    doc = snap["sessions"][0]
    doc["state"]["actors"][0]["stats"] = {}
    assert save(client, data["revision"], "sessions", "s", doc).is_success
    data["revision"] += 1
    assert post("start").status_code == 422
    module = snap["modules"][0]
    module["entries"] = []
    assert save(client, data["revision"], "modules", "m", module).is_success
    data["revision"] += 1
    assert "开场资料" in post("start").text
    assert client.get("/table/host").json()["active"] == []


def test_expiry_revocation_and_refresh(game, monkeypatch):
    _, post, event, data = game
    assert post("start").is_success
    seat = next(s for s in host.seats.values() if str(s.token) == data["token"])
    seat.deadline = 0
    event("观察")
    assert post("turn").status_code == 409
    assert seat.expiry.cancelled()
    assert post("start").is_success
    monkeypatch.setattr(host.table_data, "scope", lambda user: {"generation": "after-restore"})
    assert post("turn").status_code == 409
    assert post("turn").status_code == 409


def test_correction_invalidates_reply(game, monkeypatch):
    client, post, event, data = game
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                calls.append(json.loads(payload)["scene"])
                return json.dumps(dict(narration=calls[-1], dialogue=[], memo=""))
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("查看周围")
    assert post("turn").json()["text"] == "钟楼"
    assert post("stop").is_success
    doc = client.get("/table/library").json()["sessions"][0]
    doc["state"]["scene"] = "车站"
    assert save(client, data["revision"], "sessions", "s", doc).is_success
    data["revision"] += 1
    assert post("start").is_success
    assert post("turn").json()["text"] == "车站"
    assert calls == ["钟楼", "车站"]


def test_public_contract():
    assert host_output.unpack('{"narration":"### **线索**"}', True) == ("线索", "")
    for raw in ("private trace", "{}", '{"narration":"ok","memo":"secret"}',
                '{"narration":"ok","dialogue":[{"speaker":"KP","text":"a","note":"secret"}],"memo":""}'):
        with pytest.raises(HTTPException) as error:
            host_output.unpack(raw)
        assert "secret" not in error.value.detail


@pytest.mark.parametrize("failure,status", [
    (TimeoutError, 504), (host.HostQuotaError, 429), (host.HostIsolationError, 503),
    (ConnectionError, 503)])
def test_failure_is_private_and_retryable(game, monkeypatch, failure, status):
    client, post, event, _ = game

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                raise failure("未揭露的暗号")
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("继续")
    response = post("turn")
    assert response.status_code == status and "未揭露的暗号" not in response.text
    assert post("turn").status_code == 409
    assert client.get("/table/library").json()["sessions"][0]["hostPending"]
    assert post("start").is_success


def test_large_module_and_private_summary(game, monkeypatch):
    client, post, event, data = game
    module = client.get("/table/library").json()["modules"][0]
    module["entries"].append(dict(name="远方", text="甲" * 90000 + "北桥", secret=True))
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                ctx = json.loads(payload)
                if ctx["kind"] == "recap":
                    assert not tools and "北桥" not in payload and "keeper" not in ctx
                    return '{"narration":"守卫在场。"}'
                assert len(payload) <= 48000 and ctx["entriesPartial"]
                assert ctx["entries"][0]["name"] == "钟楼"
                if ctx["input"] == "继续":
                    assert ctx["keeper"]["summary"]["text"] == "北桥"
                hits = await dispatch("read_module", dict(keyword="北桥", index=0, offset=0))
                assert hits["matches"][0]["index"] == 2
                page = await dispatch("read_module", dict(keyword="", index=2, offset=0))
                assert page["next"]["offset"] == 3200
                return json.dumps(dict(narration="门开了。", dialogue=[dict(speaker="守卫", text="请进")],
                                       memo="北桥"))
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)
    for kind, text in [("action", "敲门"), ("recap", "回顾"), ("action", "继续")]:
        assert post("start").is_success
        event(text, kind)
        answer = post("turn")
        assert answer.is_success and "北桥" not in answer.text
        if kind != "recap":
            assert "守卫：「请进」" in answer.json()["text"]
        event.accept(answer.json())
        assert post("stop").is_success
    assert "北桥" not in json.dumps(client.get("/table/library").json()["sessions"], ensure_ascii=False)
