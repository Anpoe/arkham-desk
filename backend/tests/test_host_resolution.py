from contextlib import asynccontextmanager
import json
import os
from uuid import uuid4
from types import SimpleNamespace

import pytest

from backend.routers import table_host as host
from backend.services import host_books, host_checks, host_combat, host_party, keeper
from backend.tests.test_table_data import client as client, save
from backend.tests.test_table_host import game as game, structured


def battle(system="coc", npc_first=False, roll=35):
    stats = {"敏捷": 16, "力量": 16, "熟练加值": 2, "闪避": 55, "格斗": 60, "体质": 70,
             "HP": 12, "HP上限": 12, "AC": 15, "临时HP": 3}
    encounter = keeper.Encounter({}, stats, None)
    encounter.act("remember_npc", dict(ref="guard", hp=12, name="守卫", dex=18 if npc_first else 10, note="守门"))
    encounter.act("begin_combat", dict(participants=["guard"]))
    journal = SimpleNamespace(roll=lambda ref, slot, target, key, sides: min(sides, roll))
    return host_combat.Battle(encounter, {}, journal, system, {"HP": 12})


def exchange(**changes):
    return dict(dict(enemy="guard", skill="格斗", npcSkill=60, npcCon=60, response="反击",
                     difficulty=1, edge=0, pcDamage="1d4", pcDb="1d4", npcDamage="1d6", npcDb="0",
                     pcPierce=True, npcPierce=False, pcArmor=2, npcArmor=1), **changes)


def attack(**changes):
    return dict(dict(enemy="guard", skill="力量", proficient=True, ac=15, bonus=5,
                     damage="1d8+3", edge=0, mitigation="正常"), **changes)


@pytest.mark.parametrize("reaction,value,expected,loss", [
    ("闪避", 35, "未命中", 0), ("反击", 35, "命中", 7), ("反击", 65, "反击命中", 4),
    ("反击", 10, "重击", 11), ("直击", 95, "未命中", 0)])
def test_opposed(reaction, value, expected, loss):
    b = battle()
    assert b.declare(**exchange(response=reaction))["waiting"]["target"] == 60
    result = b.resolve(b.state.pop("exchange"), dict(total=value, target=60, passed=value <= 60))
    assert result["outcome"] == expected and result.get("damage", 0) == loss
    assert "error" in b.declare(**exchange())
    if expected == "反击命中":
        assert b.reply["resources"]["HP"] == {"before": 12, "after": 8}
    if expected == "重击":
        assert result["injury"] == "重伤"


def test_wound_and_dodge():
    b = battle(npc_first=True, roll=90)
    assert "error" in b.declare(**exchange(response="闪避"))
    result = b.declare(**exchange(response="直击", npcDamage="2d4", npcSkill=95))
    assert result["injury"] == "重伤昏迷" and result["damage"] == 6
    assert b.fight.act("advance_combat", dict(round=1, actor="guard"))["current"] == "guard"
    b = battle(npc_first=True)
    b.declare(**exchange(response="闪避", skill="闪避"))
    assert b.resolve(b.state["exchange"], dict(total=25, target=55, passed=True))["outcome"] == "未命中"


def test_dnd_natural_and_proficiency():
    b = battle("dnd")
    assert b.d20("力量", 12, "豁免", True, 0, True)["passed"]
    b.stats["力量豁免"] = 7
    assert b.d20("力量", 12, "豁免", True, 0, False)["modifier"] == 7
    assert b.d20("力量", 12, "属性检定", True, 0, False)["modifier"] == 5
    check = b.declare(**attack(ac=30, mitigation="抗性"))["waiting"]
    actor = dict(stats=b.stats, id="pc")
    bound = host_checks.bind(check, "e", actor, "dnd")
    turn = dict(hostCheck=bound, speaker="掷骰", hostDice=[20],
                text="力量 · 攻击 · D20 20 + 5 = 25 / AC 30 · 重击")
    actual = host_checks.evaluate("dnd", actor, bound, turn)
    result = b.resolve(b.state["exchange"], actual)
    assert result["damage"] == 9 and result["raw"] == 19 and result["hp"] == 3
    b = battle("dnd", True, 1)
    assert b.declare(**attack(bonus=30))["outcome"] == "未命中"
    b = battle("dnd", True, 20)
    result = b.declare(**attack())
    assert b.reply["resources"]["临时HP"]["after"] == 0 and result["injury"] == "濒死"


@pytest.mark.parametrize("bad", ["1d6*5", "100000d6", "1d1", "1d6;exit", "d6d8", {}, None, "-d6"])
def test_no_dice_code(bad):
    assert "error" in battle("dnd").declare(**attack(damage=bad))


def test_shared_items_and_ongoing_effect():
    state = {"actors": [dict(name="甲", items=[]), dict(name="乙", items=[])]}
    reply = {}
    p = host_party.Party(state, reply)
    p.move("new", "pool", "钱币", 0, 4)
    p.move("pool", "pc", "钱币", 4, 3)
    p.move("pc", "ally1", "钱币", 3, 2)
    assert "error" in p.move("pc", "ally1", "钱币", 3, 2)
    assert p.bags == {"pool": ["钱币"], "pc": ["钱币"], "ally1": ["钱币", "钱币"]}
    p.effect("流血", 0, 1, "HP", -1)
    p.tick({"HP": 5}, {"HP": 10})
    assert "resources" not in reply
    state["actors"][0]["hostEffects"] = reply["effects"]
    later = {}
    host_party.Party(state, later).tick({"HP": 5}, {"HP": 10})
    assert later["effects"] == [] and later["resources"]["HP"]["after"] == 4


def test_books_and_citations(game, monkeypatch):
    client, post, event, data = game
    module = client.get("/table/library").json()["modules"][0]
    module["resources"] = [dict(kind="book", id="sample", title="试用规则", first=2, last=4)]
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] += 1
    assert post("start", rule_books=["other"]).status_code == 409
    assert post("start", rule_books=["sample"]).is_success
    assert "error" in host_books.lookup(None, dict(first=2, last=4), "格斗", 5)
    monkeypatch.setattr(host_books, "lookup", lambda *args: host_books.excerpts([(3, "格斗示例原文")], "格斗"))

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                assert json.loads(payload)["ruleBooks"][0]["ref"] == "book1"
                assert "error" in await dispatch("cite_rule", dict(ref="book1", page=3))
                result = await dispatch("search_rules", dict(ref="book1", page=0, keyword="格斗"))
                assert result["hits"][0]["page"] == 3
                assert "error" in await dispatch("cite_rule", dict(ref="book1", page=2))
                assert (await dispatch("cite_rule", dict(ref="book1", page=3)))["cited"]
                return "请按约定选择反应。"
        yield Model()
    monkeypatch.setattr(host, "open_host", model)
    event("格斗如何裁定？")
    answer = post("turn")
    assert answer.json()["sources"] == [dict(title="试用规则", page=3)]
    assert "示例原文" not in answer.text


def test_multiple_attackers_use_remaining_temporary_hp():
    b = battle("dnd", True, 15)
    b.fight.act("remember_npc", dict(ref="guard2", hp=12, name="守卫", dex=17, note="守门"))
    b.state["combat"]["order"].insert(1, "guard2")
    assert b.declare(**attack(damage="2"))["hp"] == 12
    b.fight.act("advance_combat", dict(round=1, actor="guard"))
    assert b.declare(**attack(enemy="guard2", damage="4"))["hp"] == 9
    assert b.reply["resources"] == {"临时HP": dict(before=3, after=0), "HP": dict(before=12, after=9)}


def test_death_saves_and_stabilization():
    b = battle("dnd", True, 20)
    b.declare(**attack())
    later = host_combat.Battle(b.fight, {}, b.journal, "dnd", b.limits)
    assert later.care("pc", "save")["status"] == "恢复行动"
    assert later.reply["resources"]["HP"]["after"] == 1
    b = battle("dnd", True, 20)
    b.declare(**attack())
    b.journal.roll = lambda *args: 1
    later = host_combat.Battle(b.fight, {}, b.journal, "dnd", b.limits)
    assert later.care("pc", "save")["status"] == "濒死"
    assert b.state["injuries"]["pc"]["failures"] == 2
    later = host_combat.Battle(b.fight, {}, b.journal, "dnd", b.limits)
    assert "error" in later.care("pc", "save")
    assert later.care("pc", "stabilize")["status"] == "稳定"


def test_roll_and_exchange_retry(game, monkeypatch):
    client, post, _, data = game
    session = client.get("/table/library").json()["sessions"][0]
    session["state"]["actors"][0]["stats"].update(格斗=60, 敏捷=80, HP=12)
    observed = []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                ctx = json.loads(payload)
                if ctx["kind"] == "action":
                    await dispatch("remember_npc", dict(ref="guard", hp=12, name="守卫", dex=40, note="守门"))
                    await dispatch("begin_combat", dict(participants=["guard"]))
                    await dispatch("combat_exchange", exchange(response="直击"))
                    return "请检定。"
                observed.append(ctx["exchangeResult"])
                if len(observed) == 1:
                    raise ConnectionResetError()
                assert "error" in await dispatch("combat_exchange", exchange())
                return "击中了。"
        yield Model()
    monkeypatch.setattr(host, "open_host", model)
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="user", hostKind="action", hostEvent=data["event"], text="攻击守卫"))
    assert save(client, 2, "sessions", "s", session).is_success
    data["revision"] = 3
    assert post("start").is_success
    answer = post("turn").json()
    session.pop("hostPending")
    session["hostCheck"] = answer["check"]
    session["turns"].append(dict(role="assistant", text=answer["text"]))
    assert save(client, 3, "sessions", "s", session).is_success
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="system", hostKind="roll", hostEvent=data["event"],
        speaker="掷骰", hostCheck=session.pop("hostCheck"), hostDice=[30, 5],
        text="格斗 · 普通检定（技能 60） · D100 35 / 目标 60 · 普通成功"))
    assert save(client, 4, "sessions", "s", session).is_success
    data["revision"] = 5
    assert post("turn").status_code == 503
    assert post("start").is_success
    result = post("turn").json()
    assert "命中" in result["log"][0] and observed[0] == observed[1]
    assert post("replay").json() == result


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_live_weapon_and_rules(game, monkeypatch):
    client, post, _, data = game
    doc = client.get("/table/library").json()
    module, session = doc["modules"][0], doc["sessions"][0]
    module.update(system="dnd", resources=[dict(kind="book", id="training", title="演练规则")],
                  entries=[dict(kind="场景", name="钟楼", text="演练中。靶子编号 dummy，HP 30，AC 10，敏捷 1，不反击，无减免。")])
    monkeypatch.setattr(host_books, "lookup", lambda *args: host_books.excerpts([(7, "练习剑使用力量，熟练，伤害1d6+3。")], "练习剑"))
    assert save(client, 2, "modules", "m", module).is_success
    session["state"]["actors"][0]["stats"] = {"敏捷": 30, "力量": 16, "HP": 10, "AC": 15, "熟练加值": 2}
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="user", hostKind="action", hostEvent=data["event"],
        text="请查询并引用演练规则中的练习剑。登记靶子并开始战斗，靶子先手就跳过它的行动。我用熟练的练习剑发起普通攻击，请调用 weapon_attack 等我掷骰。"))
    assert save(client, 3, "sessions", "s", session).is_success
    data["revision"] = 4
    assert post("start", rule_books=["training"]).is_success
    answer = post("turn").json()
    assert answer["sources"] == [dict(title="演练规则", page=7)]
    assert answer["check"]["mode"] == "攻击" and answer["check"]["modifier"] == 5
    session["hostCheck"] = answer["check"]
    del session["hostPending"]
    session["turns"].append(dict(role="assistant", text=answer["text"]))
    assert save(client, 4, "sessions", "s", session).is_success
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="system", hostKind="roll", hostEvent=data["event"],
        speaker="掷骰", hostCheck=session.pop("hostCheck"), hostDice=[20],
        text="力量 · 攻击 · D20 20 + 5 = 25 / AC 10 · 重击"))
    assert save(client, 5, "sessions", "s", session).is_success
    data["revision"] = 6
    result = post("turn").json()
    assert "重击" in result["log"][0] and post("replay").json() == result
