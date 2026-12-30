"""Abandoned church, using only synthetic actors and disposable test libraries."""

from contextlib import asynccontextmanager
from copy import deepcopy
import json
import os
from time import perf_counter
from uuid import uuid4

import pytest

from backend.routers import table_host as host
from backend.tests.test_table_host import game as game, client as client, save


class Church:
    def __init__(self, game, n=3):
        self.client, self.post, _, self.data = game
        self.doc = self.client.get("/table/library").json()["sessions"][0]
        self.doc["state"].update(scene="废弃教堂", loot=["手电筒"])
        self.actors = self.doc["state"]["actors"]
        self.actors[0]["stats"].update(敏捷=60, HP=10)
        for i in range(n):
            name, job = [("艾琳", "医生"), ("威廉", "军人"), ("艾琳", "教授")][i % 3]
            self.actors.append(
                dict(
                    id=f"person{i}",
                    name=name,
                    persona=job + f"暗号{i}",
                    stats=dict(HP=10, 敏捷=80 - i, 医学=85 if not i else 15, 历史=70, 体质=50, 熟练加值=3),
                    items=["急救包"] if not i else [],
                    link=dict(id=f"card{i}"),
                )
            )
        self.save()
        assert self.post("start").is_success

    def save(self):
        assert save(self.client, self.data["revision"], "sessions", "s", self.doc).is_success
        self.data["revision"] += 1

    def send(self, text, **fields):
        event = self.data["event"] = self.doc["hostPending"] = str(uuid4())
        turn = dict(role="user", text=text, hostKind="action", hostEvent=event)
        turn.update(fields)
        self.doc["turns"].append(turn)
        self.save()
        result = self.post("turn")
        assert result.is_success, result.text
        reply = result.json()
        assert self.post("replay").json() == reply
        self.doc.pop("hostPending")
        self.doc["turns"].append(dict(role="assistant", text=reply["text"], privateTo=turn.get("privateTo")))
        if reply.get("check"):
            self.doc["hostCheck"] = reply["check"]
        self.save()
        return reply


def test_independent_voice_is_not_repeated_by_dm(game, monkeypatch):
    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                if "self" in json.loads(payload):
                    assert "gesture" in output_schema["properties"]
                    return json.dumps(dict(gesture="低头看着瓶子。", speech="先问过他们吧？",
                                           intent="询问目击者。", relation=""))
                return json.dumps(dict(narration="瓶子泛着蓝光。\n\n艾琳凑到你身边。",
                    dialogue=[dict(speaker="维斯卡", text="成交！"),
                              dict(speaker="艾琳", text="先问过他们吧？")], memo=""))
        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game, n=1)
    c.actors[1]["name"] = "艾琳·莫尔"
    c.save()
    reply = c.send("你觉得呢？", mention="person0")
    assert reply["text"] == "瓶子泛着蓝光。\n\n维斯卡：「成交！」"
    assert len(reply["voices"]) == 1
    voice = reply["voices"][0]
    assert voice["companion"] == dict(gesture="低头看着瓶子。", speech="先问过他们吧？", intent="询问目击者。")
    assert voice["text"].count("先问过他们吧？") == 1
    assert reply["teamChanges"][0]["task"] == "建议 · 询问目击者。"


def test_legacy_proposal_is_not_an_assignment_on_resume(game, monkeypatch):
    intents = iter(["私下打听。", "检查脚印。", ""])

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                data = json.loads(payload)
                if "self" in data:
                    assert not data["task"]
                    return json.dumps(dict(gesture="", speech="好。", intent=next(intents), relation=""))
                assert "私下打听" not in payload
                assert not data["team"][0].get("task")
                return json.dumps(dict(narration="地上有脚印。", dialogue=[], memo=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game, n=1)
    mate = c.actors[1]
    mate["task"] = "建议 · 引见证人。"
    load = host.keeper_store.Journal.load

    def legacy_load(journal):
        state, previous = load(journal)
        if "team" not in state:
            state["team"] = {json.dumps([mate["id"], mate["link"]["id"]]): dict(
                combatRef="mate_1", memory=[], relations={}, seen=[], phase="建议", task="引见证人。"
            )}
        return state, previous

    monkeypatch.setattr(host.keeper_store.Journal, "load", legacy_load)
    whisper = c.send("悄悄问", privateTo=mate["id"])
    assert "teamChanges" not in whisper and whisper["companion"]["intent"] == "私下打听。"
    new = c.send("你怎么看？", mention=mate["id"])
    mate["task"] = new["teamChanges"][0]["task"]
    assert mate["task"] == "建议 · 检查脚印。"
    c.post("stop")
    assert c.post("start").is_success
    assert c.send("好啊", mention=mate["id"])["teamChanges"][0]["task"] == ""
    mate["task"] = ""
    assert "teamChanges" not in c.send("继续")


def test_ordered_introduction_and_followup(game, monkeypatch):
    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                data = json.loads(payload)
                if "self" in data:
                    return json.dumps(dict(gesture="挥了挥手。", speech="至少有一半得怪他！",
                                           intent="", relation=""))
                assert data["voices"][0]["ref"] == "ally1"
                return json.dumps(dict(narration="瓦罗抬头。",
                    dialogue=[dict(speaker="@ally1", text="发言"),
                              dict(speaker="@ally1", text="发言"),
                              dict(speaker="@ally8", text="发言"),
                              dict(speaker="瓦罗", text="只有一半？"),
                              dict(speaker="@dm", text="他笑了。")], memo=""))
        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game, n=1)
    reply = c.send("引见一下。", mention="person0")
    assert reply["text"] == "瓦罗抬头。\n\n瓦罗：「只有一半？」\n\n他笑了。"
    assert len(reply["voices"]) == 1 and reply["voices"][0]["afterParagraphs"] == 1
    turns = [dict(role="assistant", text=reply["text"]),
             dict(role="assistant", speaker="艾琳", speakerId="person0", text=reply["voices"][0]["text"],
                  afterParagraphs=1)]
    history = host.conversation_history(turns, host.public_history(turns))
    assert [row["number"] for row in history] == [1, 2, 1]
    assert history[1]["text"].endswith("至少有一半得怪他！")
    assert history[2]["text"].startswith("瓦罗：「只有一半？」")
    del turns[1]["afterParagraphs"]
    assert host.conversation_history(turns, host.public_history(turns)) == history
    turns[1]["privateTo"] = "person0"
    assert host.conversation_history(turns, host.public_history(turns)) == host.public_history(turns)


def test_church(game, monkeypatch):
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                data = json.loads(payload)
                calls.append(data)
                assert "private-note" not in payload
                if "self" in data:
                    assert not tools and "keeper" not in data and "entries" not in data
                    i = data["self"]["id"][-1]
                    assert all("暗号" + j not in payload for j in "012" if j != i)
                    return json.dumps(dict(speech="知道了", intent="", relation="愿意合作"))
                assert "病史" not in payload
                if data["input"] == "分工":
                    for i in range(1, 4):
                        assert await dispatch(
                            "companion_memory", dict(ref=f"ally{i}", kind="亲历", text=f"发现{i}", share=True)
                        ) == {"recorded": True}
                    await dispatch(
                        "companion_plan",
                        dict(ref="ally2", phase="分队", task="放哨", place="后门", minutes=10, radio=""),
                    )
                    for r in ("ally1", "ally3"):
                        check = await dispatch(
                            "companion_check",
                            dict(
                                ref=r,
                                skill="医学",
                                difficulty=1,
                                edge=0,
                                mode="属性检定",
                                proficient=False,
                                hidden=r == "ally3",
                            ),
                        )
                        assert check["target"] == (85 if r == "ally1" else 15)
                        move = await dispatch(
                            "move_loot", dict(source="pool", destination=r, item="手电筒", before=1, amount=1)
                        )
                        assert ("error" in move) == (r == "ally3")
                    await dispatch("companion_resource", dict(ref="ally1", stat="HP", before=10, delta=-2))
                    await dispatch("companion_resource", dict(ref="ally1", stat="急救包", before=1, delta=-1))
                if data["input"] == "集合":
                    await dispatch(
                        "companion_plan",
                        dict(ref="ally2", phase="集合", task="", place="", minutes=0, radio=""),
                    )
                return json.dumps(dict(narration="祭坛积满灰尘", dialogue=[], memo=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game)
    assert c.send("我的病史", privateTo="person0")["speakerId"] == "person0"
    assert len(calls) == 1
    before = deepcopy(c.doc)
    result = c.send("分工")
    assert "发现" not in str(result) and "person2" not in str(result)
    assert result["teamChanges"][0]["resources"]["HP"]["after"] == 8
    assert len(result["transfers"]) == 1
    assert c.send("血迹呢？")["voices"][0]["actorId"] == "person0"
    assert "发现1" in str(calls[-2]) and "发现2" not in str(calls[-2])
    c.send("集合")
    c.post("stop")
    c.actors[1], c.actors[3] = c.actors[3], c.actors[1]
    c.actors[3]["name"] = "新名"
    c.save()
    assert c.post("start").is_success
    c.send("后门有人吗", privateTo="person1")
    assert "血迹" not in str(calls[-1]) and "发现2" in str(calls[-1])
    c.send("还记得吗", privateTo="person0")
    assert "病史" in str(calls[-1]) and "发现1" in str(calls[-1])
    c.post("stop")
    c.doc = before
    c.save()
    assert c.post("start").is_success
    c.send("还记得吗", privateTo="person0")
    assert "发现1" not in str(calls[-1]) and "病史" in str(calls[-1])


@pytest.mark.parametrize("n", [0, 1, 3, 8])
def test_budget(game, monkeypatch, n):
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                calls.append(json.loads(payload))
                if tools:
                    return json.dumps(dict(narration="请决定是否打开暗格。", dialogue=[], memo=""))
                raise TimeoutError

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game, n)
    start = perf_counter()
    assert c.send("检查血迹")["text"].startswith("请决定")
    print(n, len(calls), round(1000 * (perf_counter() - start), 1))
    assert len(calls) == 1 + int(n > 0)


@pytest.mark.skipif(os.getenv("ARKHAM_TEAM_LIVE") != "1", reason="local Codex, synthetic data only")
def test_live(game):
    c = Church(game)
    start = perf_counter()
    reply = c.send("艾琳医生，你能帮我检查血迹吗？", privateTo="person0")
    print(round(perf_counter() - start, 1), reply["text"])
    assert reply["speakerId"] == "person0" and "暗号" not in reply["text"]


def test_initiative_tactics_and_reaction(game, monkeypatch):
    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                team = json.loads(payload)["team"]
                heroes = [x["combatRef"] for x in team]
                for i in range(2):
                    assert "error" not in await dispatch(
                        "remember_npc", dict(ref=f"cult{i}", name="敌人", hp=12, dex=70 - i, note="放哨")
                    )
                combat = await dispatch("begin_combat", dict(participants=["cult0", "cult1"]))
                assert combat["order"] == [*heroes, "cult0", "cult1", "pc"]
                protect = dict(ref="ally1", target="pc", tactic="保护")
                assert "error" not in await dispatch("companion_tactic", protect)
                assert "error" in await dispatch("companion_tactic", protect)
                assert (await dispatch("advance_combat", {"round": 1, "actor": heroes[0]}))[
                    "current"
                ] == heroes[1]
                attack = dict(
                    ref="ally2",
                    weapon="",
                    enemy="cult0",
                    skill="敏捷",
                    npcSkill=999,
                    npcCon=50,
                    edge=0,
                    difficulty=1,
                    response="直击",
                    pcDamage="1",
                    npcDamage="3",
                    pcDb="0",
                    npcDb="0",
                    pcPierce=False,
                    npcPierce=False,
                    pcArmor=1,
                    npcArmor=0,
                )
                assert "error" in await dispatch("companion_exchange", attack)
                await dispatch(
                    "companion_memory", dict(ref="ally2", kind="目击敌人", text="cult0", share=True)
                )
                assert "error" in await dispatch("companion_exchange", dict(attack, weapon="急救包"))
                assert "error" not in await dispatch("companion_exchange", attack)
                for hero in heroes[1:]:
                    await dispatch("advance_combat", {"round": 1, "actor": hero})
                result = await dispatch("companion_exchange", attack)
                assert result["target"] == heroes[1] and result["damage"] == 2
                await dispatch("advance_combat", {"round": 1, "actor": "cult0"})
                assert (await dispatch("advance_combat", {"round": 1, "actor": "cult1"}))["current"] == "pc"
                return json.dumps(dict(narration="是否撤退？", dialogue=[], memo=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    monkeypatch.setattr(host.keeper_store.secrets, "randbelow", lambda sides: 1)
    c = Church(game)
    result = c.send("迎战")
    assert result["teamChanges"][1]["resources"]["HP"] == dict(before=10, after=8)
    assert "resources" not in result


def test_manual_dnd(game, monkeypatch):
    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                data = json.loads(payload)
                if data["kind"] == "action":
                    await dispatch(
                        "companion_check",
                        dict(
                            ref="ally1",
                            skill="敏捷",
                            mode="属性检定",
                            difficulty=13,
                            proficient=True,
                            edge=0,
                            hidden=False,
                        ),
                    )
                else:
                    assert data["check"]["total"] == 17 and data["check"]["actorId"] == "person0"
                return json.dumps(dict(narration="检查锁孔", dialogue=[], memo=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game)
    c.post("stop")
    c.actors[1]["stats"]["敏捷"] = 18
    c.doc["teamOptions"] = dict(manualDice=True)
    module = c.client.get("/table/library").json()["modules"][0]
    module["system"] = "dnd"
    assert save(c.client, c.data["revision"], "modules", "m", module).is_success
    c.data["revision"] += 1
    c.save()
    assert c.post("start").is_success
    check = c.send("调查锁孔")["check"]
    assert check["actorId"] == "person0" and check["modifier"] == 7
    c.send(
        "敏捷 · 属性检定 · D20 10 + 7 = 17 / DC 13 · 成功",
        hostKind="roll",
        role="system",
        hostCheck=c.doc.pop("hostCheck"),
        hostDice=[10],
        speaker="掷骰",
    )


@pytest.mark.skipif(os.getenv("ARKHAM_TEAM_LIVE") != "1", reason="local Codex, synthetic data only")
@pytest.mark.parametrize("n", [0, 1, 3, 8])
def test_live_group(game, n):
    c = Church(game, n)
    start = perf_counter()
    result = c.send("我指着地上的血迹，询问在场的伙伴是否愿意帮忙检查。先听听意见，不进行检定。")
    print(
        "LIVE",
        n,
        round(perf_counter() - start, 1),
        result.get("companionCalls", 0),
        result["text"][:100],
        [v["actorId"] for v in result.get("voices", [])],
    )
    assert "暗号" not in str(result)
    assert result.get("companionCalls", 0) <= 2


def test_private_relay_and_concurrent_clock(game, monkeypatch):
    heard = {}

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                d = json.loads(payload)
                if "self" in d:
                    key = d["self"]["id"]
                    heard[key] = payload
                    return json.dumps(
                        dict(
                            speech="看见蓝衣人" if key == "person1" else "继续观察",
                            intent="",
                            relation="可信",
                        )
                    )
                if d["input"] == "留意周围":
                    await dispatch(
                        "companion_memory", dict(ref="ally2", kind="亲历", text="蓝衣人往东", share=True)
                    )
                    await dispatch(
                        "companion_memory", dict(ref="ally2", kind="亲历", text="隐秘身世", share=False)
                    )
                    assert await dispatch("companion_call", dict(ref="ally2", to="ally1")) == dict(said=True)
                    for r in ("ally2", "ally3"):
                        await dispatch(
                            "companion_plan",
                            dict(ref=r, phase="分队", task="观察", place=r, minutes=10, radio=""),
                        )
                    await dispatch("advance_time", dict(minutes=10, start="08:00"))
                    assert "error" in await dispatch("advance_time", dict(minutes=10, start=""))
                else:
                    assert all(t["due"] for t in d["team"][1:])
                    for r in ("ally2", "ally3"):
                        await dispatch(
                            "companion_plan",
                            dict(ref=r, phase="集合", task="", place="", minutes=0, radio=""),
                        )
                return json.dumps(dict(narration="风声掠过。", dialogue=[], memo=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game)
    result = c.send("留意周围")
    assert "蓝衣人" not in str(result) and "08:10" in result["time"]
    c.send("回来吧")
    for i in [0, 2]:
        c.send("有情况吗", privateTo=f"person{i}")
    assert "看见蓝衣人" in heard["person0"] and "往东" not in heard["person0"]
    assert "蓝衣人" not in heard["person2"] and "隐秘身世" not in heard["person0"]


def test_companion_map_does_not_reveal_room():
    from backend.tests.test_exploration import board, act

    b = board()
    b.allies = {"mate_x": "艾琳"}
    b.tokens["mate_x"] = "hall"
    assert "error" not in act(b, "move", "upper", "mate_x")
    assert "upper" in b.visible("mate_x") and "upper" not in b.state["seen"]
    assert "艾琳" not in str(b.view())
    assert "error" in act(b, "reveal", "upper", "mate_x")


def test_named_and_paused(game, monkeypatch):
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                data = json.loads(payload)
                if tools:
                    assert "error" in await dispatch("companion_call", dict(ref="ally2", to="public"))
                    return json.dumps(dict(narration="你还在祭坛旁。", dialogue=[], memo=""))
                calls.append(data["self"]["id"])
                return json.dumps(dict(speech="还不确定", intent="", relation=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game)
    c.doc["mode"] = "party"
    c.doc["teamOptions"] = dict(mode="节省", initiative="被动")
    result = c.send("血迹来源？", mention="person2")
    assert [v["actorId"] for v in result["voices"]] == ["person2"]
    c.doc["teamOptions"]["initiative"] = "暂停"
    c.send("血迹来源？")
    assert calls == ["person2"]


def test_separation_disconnect_and_rejoin(game, monkeypatch):
    requests = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                d = json.loads(payload)
                requests.append(d)
                if d["input"] == "各自调查":
                    for i in (1, 2):
                        await dispatch(
                            "companion_plan",
                            dict(
                                ref=f"ally{i}",
                                phase="分队",
                                task="寻找痕迹",
                                place=f"侧门{i}",
                                minutes=10,
                                radio="",
                            ),
                        )
                    await dispatch("companion_resource", dict(ref="ally1", stat="HP", before=10, delta=-3))
                    await dispatch("companion_resource", dict(ref="ally1", stat="急救包", before=1, delta=-1))
                elif d["input"] == "回来":
                    assert d["team"][0]["stats"]["HP"] == 7
                    await dispatch(
                        "companion_plan",
                        dict(ref="ally1", phase="集合", task="", place="", minutes=0, radio=""),
                    )
                else:
                    assert d["speakingAs"] == "ally3"
                    assert "error" in await dispatch("adjust_resource", dict(stat="MP", before=8, delta=-1))
                return json.dumps(dict(narration="你在大厅等待。", dialogue=[], memo=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game)
    reply = c.send("各自调查")
    assert "resources" not in str(reply) and "急救包" not in str(reply)
    c.post("stop")
    assert c.post("start").is_success
    reply = c.send("回来")
    assert reply["teamChanges"][0]["resources"]["HP"]["after"] == 7
    assert reply["teamChanges"][0]["inventory"][0]["item"] == "急救包"
    c.actors[3]["paused"] = True
    c.send("我在这里。", speakingAs="person2")
    assert len(requests) == 3


def test_rejected_recipient_never_becomes_public(game, monkeypatch):
    def reject(*a, **kw):
        pytest.fail("unexpected model request")

    monkeypatch.setattr(host, "open_host", reject)
    c = Church(game)
    c.actors[2]["paused"] = True
    for target in ("person1", "missing"):
        event = c.data["event"] = c.doc["hostPending"] = str(uuid4())
        c.doc["turns"].append(
            dict(role="user", text="私人消息", privateTo=target, hostEvent=event, hostKind="action")
        )
        c.save()
        assert c.post("turn").status_code == 409
        assert c.client.get("/table/library").json()["sessions"][0]["turns"][-1]["privateTo"] == target
        assert c.post("start").is_success


def test_prerequisite_order_and_recovery(game, monkeypatch):
    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                async def plan(ref, phase, task):
                    return await dispatch(
                        "companion_plan", dict(ref=ref, phase=phase, task=task, place="", minutes=0, radio="")
                    )

                if json.loads(payload)["input"] == "准备":
                    assert "error" not in await plan("ally1", "声明", "照明")
                    assert "waiting" in await dispatch("companion_wait", dict(ref="ally2", after="ally1"))
                    assert "error" in await plan("ally2", "声明", "观察")
                else:
                    assert "error" in await plan("ally2", "声明", "观察")
                    assert "error" not in await plan("ally1", "完成", "照明")
                    assert "error" not in await plan("ally2", "声明", "观察")
                return json.dumps(dict(narration="等待信号。", dialogue=[], memo=""))

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    c = Church(game)
    c.send("准备")
    c.post("stop")
    assert c.post("start").is_success
    assert c.send("继续")["teamChanges"][1]["task"] == "声明 · 观察"
