"""Private game progress is not part of the player library payload."""
import copy
from contextlib import asynccontextmanager, closing
import json
import os
from uuid import uuid4

import pytest

from backend.routers import table_host as host
from backend.services import keeper, keeper_store
from backend.tests.test_table_data import client as client, save
from backend.tests.test_table_host import game as game, structured


def guard(ref, hp=8, dex=50):
    return dict(ref=ref, name="巡夜人", hp=hp, dex=dex, note="暗号：松针")


@pytest.mark.parametrize("value,target,result", [
    (1, 0, "大成功"), (100, 95, "大失败"), (96, 49, "大失败"),
    (96, 50, "失败"), (10, 50, "极难成功"), (25, 50, "困难成功"), (26, 50, "成功")])
def test_roll_grades(value, target, result):
    assert keeper.grade(value, target) == result


def test_order_and_duplicate_actions():
    state = {}
    fight = keeper.Encounter(state, {"敏捷": 55, "HP": 10}, None)
    act = fight.act
    act("remember_npc", guard("east", dex=70))
    act("remember_npc", guard("west"))
    assert "error" in act("remember_npc", guard("east", hp=1))
    assert "error" in act("begin_combat", {"participants": ["east", "east"]})
    order = act("begin_combat", {"participants": ["west", "east"]})
    assert order["order"] == ["east", "pc", "west"]
    assert "error" in act("advance_combat", dict(actor="west", round=1))
    assert act("advance_combat", dict(actor="east", round=1))["current"] == "pc"
    hit = dict(actor="pc", target="west", before=8, damage=12)
    assert act("npc_damage", hit)["hp"] == 0
    assert "error" in act("npc_damage", hit)
    assert state["npcs"]["east"]["hp"] == 8
    new = act("advance_combat", dict(actor="pc", round=1))
    assert new["current"] == "east" and new["round"] == 2
    assert "error" in act("advance_combat", dict(actor="pc", round=1))
    assert act("advance_combat", dict(actor="east", round=2))["current"] == "pc"
    assert "error" in act("npc_damage", dict(hit, target="east"))
    assert "error" in act("advance_combat", dict(actor="pc", round=2))
    assert "error" in act("end_combat", dict(round=1))
    assert act("end_combat", dict(round=2))["finished"]
    assert "combat" not in state and state["npcs"]["west"]["hp"] == 0


def test_multiple_targets_and_independent_conditions():
    state = {}
    fight = keeper.Encounter(state, {"敏捷": 80, "HP": 10}, None)
    act = fight.act
    for ref in ("east", "west"):
        act("remember_npc", guard(ref))
    act("begin_combat", {"participants": ["east", "west"]})
    for ref in ("east", "west"):
        hit = dict(actor="pc", target=ref, before=8, damage=2)
        assert act("npc_damage", hit)["hp"] == 6
        assert "error" in act("npc_damage", dict(hit, before=6))
    condition = dict(target="pc", name="眩晕", before=0, rounds=2, round=1)
    for bad in (dict(target="none"), dict(rounds=0), dict(rounds=True), dict(round=2), dict(before=1)):
        assert "error" in act("combat_condition", {**condition, **bad})
    assert act("combat_condition", condition)["rounds"] == 2
    assert "error" in act("combat_condition", dict(condition, before=2, rounds=1))
    assert act("combat_condition", dict(condition, target="west", rounds=1))["rounds"] == 1
    for ref in ("pc", "east", "west"):
        act("advance_combat", dict(actor=ref, round=1))
    assert state["combat"]["conditions"] == {"pc": {"眩晕": 1}}
    resumed = keeper.Encounter(state, fight.stats, None)
    assert resumed.act("combat_condition", dict(condition, before=1, rounds=0, round=2))["rounds"] == 0
    assert not state["combat"]["conditions"]
    assert len(fight.effects) == 4


def test_hidden_roll_retry_and_recovery(game, monkeypatch):
    client, post, event, data = game
    draws, attempts = [], []

    def draw(n):
        draws.append(n)
        return 22

    # Patch this service only. The library still uses real UUIDs and tokens.
    from types import SimpleNamespace
    monkeypatch.setattr(keeper_store, "secrets", SimpleNamespace(randbelow=draw))

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                attempts.append(json.loads(payload))
                await dispatch("remember_npc", guard("east"))
                await dispatch("remember_npc", guard("west"))
                check = dict(ref="east", skill="聆听", target=50, difficulty=2)
                result = await dispatch("secret_check", check)
                assert result == {"grade": "困难成功", "passed": True}
                assert "error" in await dispatch("secret_check", dict(check, target=90))
                if len(attempts) == 1:
                    raise ConnectionError("lost")
                return "门外的脚步停了。"
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("我踮起脚。")
    assert post("turn").status_code == 503
    assert post("start").is_success
    response = post("turn")
    assert response.is_success, response.text
    assert post("stop").is_success and post("start").is_success
    assert post("turn").json() == response.json()
    assert draws == [100] and len(attempts) == 2
    assert response.json() == {"text": "门外的脚步停了。", "event": data["event"], "clues": []}
    library = client.get("/table/library").json()
    assert "松针" not in json.dumps(library, ensure_ascii=False)
    with closing(host.table_data.connect(False)) as db:
        assert db.execute("SELECT count(*) FROM keeper_history").fetchone()[0] == 0
    # Skipping a reply must not activate its hidden state.
    doc = library["sessions"][0]
    doc.pop("hostPending")
    assert save(client, data["revision"], "sessions", "s", doc).is_success
    with closing(host.table_data.connect(False)) as db:
        assert db.execute("SELECT count(*) FROM keeper_history").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM keeper_pending").fetchone()[0] == 0


def test_saved_encounter_fork_and_deletion(game, monkeypatch):
    client, post, _, data = game
    session = client.get("/table/library").json()["sessions"][0]
    session["state"]["actors"][0]["stats"].update(敏捷=70, HP=10)
    contexts = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                ctx = json.loads(payload)
                contexts.append(ctx["keeper"])
                if ctx["input"] == "开战":
                    await dispatch("remember_npc", guard("west"))
                    await dispatch("remember_npc", guard("east"))
                    await dispatch("begin_combat", dict(participants=["east", "west"]))
                    return "两名巡夜人拔出短棍。"
                if ctx["input"] == "攻击":
                    await dispatch("npc_damage", dict(actor="pc", target="east", before=8, damage=3))
                    await dispatch("advance_combat", dict(actor="pc", round=1))
                    return "右边的巡夜人踉跄了一步。"
                return "你继续观察。"
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)

    def write(doc):
        rev = client.get("/table/library").json()["revision"]
        assert save(client, rev, "sessions", doc["id"], doc).is_success
        data["revision"] = rev + 1

    def play(doc, text):
        data.update(token=str(uuid4()), branch=doc["id"], event=str(uuid4()))
        doc["hostPending"] = data["event"]
        doc["turns"].append(dict(role="user", text=text, hostEvent=data["event"], hostKind="action"))
        write(doc)
        assert post("start").is_success
        answer = post("turn")
        assert answer.is_success, answer.text
        assert "松针" not in answer.text
        doc["turns"].append(dict(role="assistant", text=answer.json()["text"]))
        del doc["hostPending"]
        write(doc)
        assert post("stop").is_success

    play(session, "开战")
    fork = copy.deepcopy(session)
    fork.update(id="before-hit", parentId="s", branchAt=len(fork["turns"]) + 1)
    play(session, "攻击")
    play(session, "观察")
    assert contexts[-1]["npcs"]["east"]["hp"] == 5
    assert contexts[-1]["npcs"]["west"]["hp"] == 8
    assert contexts[-1]["combat"]["current"] == "east"
    write(fork)
    play(fork, "观察")
    assert contexts[-1]["npcs"]["east"]["hp"] == 8
    assert contexts[-1]["combat"]["current"] == "pc"
    library = client.get("/table/library").json()
    assert "松针" not in json.dumps(library, ensure_ascii=False)
    assert save(client, library["revision"], "sessions", "s", None).is_success
    with closing(host.table_data.connect(False)) as db:
        assert db.execute("SELECT DISTINCT branch FROM keeper_history").fetchall() == [("before-hit",)]


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_live_keeper(game):
    client, post, _, data = game
    library = client.get("/table/library").json()
    module, session = library["modules"][0], library["sessions"][0]
    module["entries"] = [dict(name="码头", kind="场景", text=(
        "清晨，冲突开始。两名巡夜人同名，编号 east、west，HP 均为 8，敏捷分别为 50、40。"
        "两人私下约定的暗号为星沙。开场请分别用 remember_npc 登记且把暗号记入备忘，"
        "对 east 进行聆听暗骰，技能 45、普通难度。随后用 begin_combat 开始战斗，"
        "等待调查员先行动。对玩家只叙述可见情景，不公开暗号、数值、暗骰或内部编号。"))]
    assert save(client, 2, "modules", "m", module).is_success
    session["state"]["actors"][0]["stats"].update(敏捷=75, HP=10)
    session["state"]["scene"] = "码头"
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="user", hostKind="action", hostEvent=data["event"],
                                 text="按码头的开场安排，让两名巡夜人进入战斗。轮到我时停下。"))
    assert save(client, 3, "sessions", "s", session).is_success
    data["revision"] = 4
    assert post("start").is_success
    response = post("turn")
    assert response.is_success, response.text
    public = response.json()
    assert public["combatRound"] == 1
    assert not any(s in public["text"] for s in ("星沙", "east", "west", "暗骰", "45"))
    with closing(host.table_data.connect(False)) as db:
        rolls, state = db.execute("SELECT rolls,state FROM keeper_pending").fetchone()
        assert len(json.loads(rolls)) == 1
        assert json.loads(state)["combat"]["order"] == ["pc", "east", "west"]
    del session["hostPending"]
    session["turns"].append(dict(role="assistant", text=public["text"]))
    assert save(client, 4, "sessions", "s", session).is_success
    assert post("stop").is_success
    assert "星沙" not in json.dumps(client.get("/table/library").json()["sessions"], ensure_ascii=False)
    with closing(host.table_data.connect(False)) as db:
        state = json.loads(db.execute("SELECT state FROM keeper_history").fetchone()[0])
        assert set(state["npcs"]) == {"east", "west"}
        assert state["combat"]["current"] == "pc"
