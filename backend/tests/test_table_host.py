"""Only the isolated owner library is available to these requests."""
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import subprocess
from uuid import uuid4

import pytest

from backend.routers import table_host as host
from backend.tests.test_table_data import client as client, save


def structured(turn):
    async def reply(self, payload, *, output_schema):
        text = await turn(self, payload)
        if output_schema == host.host_output.PUBLIC:
            return json.dumps(dict(narration=text))
        assert output_schema == host.host_output.STORY
        return json.dumps(dict(narration=text, dialogue=[], memo=""))
    return reply


@pytest.fixture
def game(client, request):
    client.app.include_router(host.router)
    client.app.include_router(host.mcp_router)

    @client.app.middleware("http")
    async def desktop(request, call_next):
        request.scope["arkham.host_mcp"] = "remote" not in request.headers and "origin" not in request.headers
        request.scope["arkham.local"] = "remote" not in request.headers
        request.scope["arkham.play"] = request.headers.get("remote") == "phone"
        return await call_next(request)

    with client:
        module = dict(title="雾港", system="coc", entries=[
            dict(name="钟楼", kind="场景", text="贴门听时必须发起普通聆听检定。听清时发放铜铃线索。")])
        assert save(client, 0, "modules", "m", module).is_success
        session = dict(moduleId="m", title="钟楼", mode="solo", state=dict(scene=getattr(request, "param", "钟楼"), known=[],
                       time="", goals=[], actors=[dict(id="pc", name="安娜", stats={"聆听": 50, "MP":8}, items=["封蜡"])]),
                       turns=[dict(role="system", text="private-note", note=True)])
        assert save(client, 1, "sessions", "s", session).is_success
        data = dict(branch="s", token=str(uuid4()), revision=2)

        def post(action, **changes):
            return client.post("/table/host", json=dict(data, action=action, **changes))

        def event(text, kind="action", **extra):
            data["event"] = str(uuid4())
            session["hostPending"] = data["event"]
            session["turns"].append(dict(role="system" if kind == "roll" else "user",
                text=text, hostKind=kind, hostEvent=data["event"],
                speaker="掷骰" if kind == "roll" else "安娜",
                hostCheck=session.pop("hostCheck", None) if kind == "roll" else None,
                hostDice=[20, 3] if kind == "roll" else None,
                privateTo="player" if kind == "query" else None, **extra))
            assert save(client, data["revision"], "sessions", "s", session).is_success
            data["revision"] += 1
        def accept(reply):
            assert session.pop("hostPending") == reply["event"]
            if reply.get("check"):
                session["hostCheck"] = reply["check"]
            session["turns"].append(dict(role="assistant", text=reply["text"],
                privateTo=session["turns"][-1].get("privateTo")))
            assert save(client, data["revision"], "sessions", "s", session).is_success
            data["revision"] += 1
        event.accept = accept
        try:
            yield client, post, event, data
        finally:
            post("stop")
            # Browser clients have their own tokens, including after a takeover.
            client.portal.call(host.close_all)


def test_turn_preview_is_public_only():
    from types import SimpleNamespace

    preview = host.TurnPreview()
    seat = SimpleNamespace(reply={}, board=None)
    preview.context = [{"secret": True, "text": "钟楼的密道藏在左墙后面"}], {}, []
    for raw in ['{"memo":"秘密', '{"narration":"钟楼的密', '{"narration":"钟楼的密道藏在左墙',
                '{"narration":"半个转义\\', '{"narration":"\\ud800']:
        preview.receive(raw)
        assert preview.visible(seat) == ""
    preview.receive('{"narration":"有人\\n敲门。","dialogue":[{"speaker":"瓦罗","text":"早安"}],"memo":"秘密')
    assert preview.visible(seat) == "有人\n敲门。\n\n瓦罗：「早安」"
    seat.reply["voices"] = [{"text": "队友插话"}]
    assert preview.visible(seat) == "有人\n敲门。"
    preview.receive('{"narration":"开门。","dialogue":[{"speaker":"@ally1","text":"发言"}]}')
    seat.reply = {}
    assert preview.visible(seat) == "开门。"


def test_desktop_preview_rejected_final_is_not_saved(game, monkeypatch):
    import asyncio

    client, post, event, data = game

    @asynccontextmanager
    async def model(*args):
        class Runner:
            async def turn(self, payload, *, output_schema):
                self.preview('{"narration":"窗外')
                await asyncio.sleep(0.4)
                return '{"narration":"未完成"'
        yield Runner()

    monkeypatch.setattr(host, "open_host", model)
    assert post("start").is_success
    event("看窗外")
    response = client.post("/table/host", json=dict(data, action="turn"),
                           headers={"Accept": "application/x-ndjson"})
    frames = [json.loads(line) for line in response.iter_lines()]
    assert frames[0] == {"preview": "窗外"} and frames[-1]["status"] == 502
    assert "未完成" not in response.text
    assert post("inspect").json()["status"] != "ready"


def test_events_only_notify_the_changed_branch():
    import asyncio
    from backend.services import table_events

    async def check():
        key = ("one", "s")
        stream = table_events.stream(key)
        try:
            assert await anext(stream) == b": online\n\n"
            await asyncio.to_thread(table_events.notify, ("other", "s"))
            await asyncio.to_thread(table_events.notify, ("one", "other"))
            next_event = asyncio.create_task(anext(stream))
            await asyncio.sleep(0.02)
            assert not next_event.done()
            await asyncio.to_thread(table_events.notify, key)
            assert await asyncio.wait_for(next_event, 1) == b"data: changed\n\n"
        finally:
            await stream.aclose()
        assert key not in table_events._watchers

    asyncio.run(check())


def test_shared_turn_survives_detached_request(game, monkeypatch):
    import asyncio
    from fastapi import Request, Response
    from backend.auth import CurrentUser

    client, post, event, data = game
    assert post("start", remember=True).json()["shared"]
    event("我查看门锁。")
    calls = []

    async def detach():
        entered, finish = asyncio.Event(), asyncio.Event()

        @asynccontextmanager
        async def fake(tools, dispatch, instructions):
            class Model:
                @structured
                async def turn(self, payload):
                    calls.append(payload)
                    entered.set()
                    await finish.wait()
                    return "锁上有蜡。"
            yield Model()
        monkeypatch.setattr(host, "open_host", fake)
        request = Request({"type": "http", "arkham.local": True})
        user = CurrentUser("one", "one", "admin")
        task = asyncio.create_task(host.control(host.Command(action="turn", **data), request, Response(), user))
        await asyncio.wait_for(entered.wait(), 4)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        seat = host.seats["one", "s"]
        check = host.BindingRequest(branch="s", revision=data["revision"])
        assert (await host.binding(check, request, Response(), user))["status"] == "busy"
        finish.set()
        await asyncio.wait_for(seat.current, 4)
        seat.delivery_until = 0
        assert (await host.binding(check, request, Response(), user))["status"] == "replay"
        assert (await host.binding(check, request, Response(), user))["status"] == "busy"

    client.portal.call(detach)
    reply = post("replay").json()
    assert reply["text"] == "锁上有蜡。"
    event.accept(reply)
    assert len(calls) == 1
    assert client.post("/table/host/binding", json=dict(branch="s", revision=2)).json() == dict(
        status="sync", revision=data["revision"])


def test_exclusive_local_session(game):
    client, post, event, data = game
    assert client.post("/table/host", json=dict(data, action="start"),
                       headers={"remote": "1"}).status_code == 403
    assert post("start", branch="not-mine").status_code == 404
    assert post("start").is_success
    other = str(uuid4())
    assert post("start", token=other).status_code == 423
    assert post("stop", token=other).is_success
    assert post("start", token=other).status_code == 423
    assert post("turn", token=other).status_code == 409
    assert post("takeover", token=other).is_success
    assert post("turn").status_code == 409
    assert post("takeover").is_success
    assert post("stop").is_success
    assert post("turn").status_code == 409


def test_tools_and_retries(game, monkeypatch):
    client, post, event, data = game
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                assert "private-note" not in payload
                calls.append(json.loads(payload))
                kind = calls[-1]["kind"]
                if kind == "action":
                    assert "error" in await dispatch("request_check", dict(skill="不存在", difficulty=1))
                    await dispatch("request_check", dict(skill="聆听", difficulty=2))
                    return "请聆听"
                if kind == "query":
                    assert not tools and "keeper" not in calls[-1] and "entries" not in calls[-1]
                    assert "error" in await dispatch("set_scene", dict(scene="禁止"))
                    return "只回答"
                await dispatch("give_clue", dict(name="铜铃", text="门内的声音"))
                await dispatch("set_scene", dict(scene="门厅"))
                return "铜铃响了"
        yield Model()
    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("我贴着门听")
    assert post("turn", revision=2).status_code == 409
    first = post("turn").json()
    assert first["check"] == dict(skill="聆听", difficulty=2, target=50,
                                 actorId="pc", requestId=data["event"], rules="CoC 7")
    assert post("turn").json() == first and len(calls) == 1
    event.accept(first)
    event("难度是多少", "query")
    query = post("turn").json()
    assert "scene" not in query
    event.accept(query)
    event("聆听 · 困难检定（技能 50） · D100 23 / 目标 25 · 困难成功", "roll")
    answer = post("turn").json()
    assert calls[-1]["check"]["passed"] and calls[-1]["check"]["total"] == 23
    assert answer["scene"] == "门厅" and answer["clues"][0]["name"] == "铜铃"
    assert len(calls) == 3
    assert post("turn", event=str(uuid4())).status_code == 409


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_codex_with_saved_event(game):
    client, post, event, data = game
    assert post("start").is_success
    event("我贴着门听，请进行普通聆听检定。")
    first = post("turn")
    assert first.is_success, first.text
    assert first.json()["check"] == dict(skill="聆听", target=50, difficulty=1,
                                         actorId="pc", requestId=data["event"], rules="CoC 7")
    event.accept(first.json())
    event("聆听 · 普通检定（技能 50） · D100 23 / 目标 50 · 困难成功", "roll")
    answer = post("turn")
    assert answer.is_success, answer.text
    assert "铜铃" in answer.json()["text"] and answer.json()["clues"]


@pytest.mark.skipif(not os.getenv("ARKHAM_HOST_BROWSER"), reason="requires Playwright Python")
def test_saved_browser_flow(game, monkeypatch):
    from backend.tests.test_host_launch import launch_request
    monkeypatch.setenv("ARKHAM_TEST_RESUME", launch_request("钟楼"))
    monkeypatch.setenv("ARKHAM_TEST_CHOICES", launch_request("雾港"))
    monkeypatch.setenv("ARKHAM_TEST_NEW", launch_request("雾港", "new"))
    monkeypatch.setenv("ARKHAM_TEST_MISSING", launch_request("失落的灯塔"))
    client, _, _, _ = game
    second = client.get("/table/library").json()["sessions"][0]
    dnd = os.getenv("ARKHAM_HOST_DND") == "1"
    opening = os.getenv("ARKHAM_HOST_OPENING") == "1"
    modified = os.getenv("ARKHAM_HOST_EDGE") == "1"
    if opening:
        second["turns"] = []
    second["state"]["actors"][0]["stats"].update(敏捷=14 if dnd else 75, HP=10)
    assert save(client, 2, "sessions", "s", second).is_success
    second["title"] = "另一场雨夜"
    assert save(client, 3, "sessions", "second", second).is_success
    if dnd:
        module = dict(title="雾港", system="dnd", entries=[
            dict(name="钟楼", kind="场景", text="跨越断桥需要敏捷属性检定，DC 13。")])
        assert save(client, 4, "modules", "m", module).is_success
    if os.getenv("ARKHAM_HOST_LIVE") != "1":
        if not dnd:
            module = client.get("/table/library").json()["modules"][0]
            module["entries"][0]["id"] = "clock"
            module.update(resources=[dict(kind="audio", id="rain", title="钟楼雨声"),
                                     dict(kind="audio", id="score", title="背景氛围"),
                                     dict(kind="audio", id="door", title="开门声"),
                                     dict(kind="audio", id="bell", title="提示铃"),
                                     dict(kind="book", id="rules", title="规则示例", first=2, last=8)],
                          assets=[dict(kind="map", id="clockmap", title="钟楼外观", entryId="clock", public=True),
                                  dict(kind="map", id="secretmap", title="暗门", entryId="clock", public=False)])
            assert save(client, 4, "modules", "m", module).is_success
        rolls = []
        version = [4]
        monkeypatch.setattr(host, "campaign_scope", lambda user, cid: ("远航", {"m"}, version[0]))

        @asynccontextmanager
        async def simulated(tools, dispatch, instructions):
            class Host:
                @structured
                async def turn(self, payload):
                    assert "玩家的私密假说" not in payload and "1d6" not in payload
                    if json.loads(payload)["kind"] == "query":
                        assert not tools and "keeper" not in payload and "松针" not in payload
                        assert json.loads(payload)["pendingCheck"]["requestId"]
                        return "请使用下方的检定按钮。"
                    if json.loads(payload)["kind"] == "recap":
                        assert not tools and "keeper" not in payload and "松针" not in payload
                        assert "现在需要检定吗" not in payload
                        return "你在钟楼完成了一次检定。"
                    if json.loads(payload)["kind"] == "action":
                        if not dnd:
                            assert "暗门" not in payload
                            if "钟楼雨声" in payload:
                                assert "search_rules" in tools and "规则示例" in payload
                                assert await dispatch("media_cue", dict(action="play", ref="audio1")) == {"queued": True}
                                if not json.loads(payload)["input"].startswith("请开始冒险"):
                                    for action, n in [("music", 2), ("effect", 3), ("prompt", 4)]:
                                        assert (await dispatch("media_cue", dict(action=action, ref=f"audio{n}")))["queued"]
                                    assert (await dispatch("advance_time", dict(start="23:50", minutes=15)))["time"] == "第2天 00:05"
                                assert await dispatch("media_cue", dict(action="show", ref="image1")) == {"queued": True}
                            else:
                                assert "search_rules" not in tools
                                assert "error" in await dispatch("media_cue", dict(action="play", ref="audio1"))
                        if json.loads(payload)["input"] == "看看四周":
                            context = json.loads(payload)
                            assert context["scene"] == "Lighthouse · 旧码头"
                            assert context["actor"]["stats"]["MP"] == 6
                            assert context["history"][-1]["speaker"] == "人工更正"
                            assert "沿用骰点" in context["history"][-3]["text"]
                            assert context["keeper"]["recentEffects"][-1]["resources"]["MP"]["after"] == 7
                            return "码头上只有灯光。"
                        if json.loads(payload)["input"].startswith("请开始冒险"):
                            return "钟楼的门虚掩着。"
                        if dnd:
                            assert "secret_check" not in tools
                            if modified:
                                await dispatch("request_modified_check", dict(skill="敏捷", difficulty=13, edge=1))
                            else:
                                await dispatch("request_check", dict(skill="敏捷", difficulty=13))
                            return "请进行敏捷检定。"
                        await dispatch("remember_npc", dict(ref="guard", name="守卫", hp=8, dex=40, note="暗号松针"))
                        await dispatch("begin_combat", dict(participants=["guard"]))
                        await dispatch("move_loot", dict(source="new", destination="pool", item="银币", before=0, amount=2))
                        await dispatch("ongoing_effect", dict(name="祝福", before=0, actions=2, stat="", delta=0))
                        await dispatch("combat_condition", dict(target="pc", name="耳鸣", round=1, before=0, rounds=2))
                        await dispatch("combat_condition", dict(target="guard", name="松针", round=1, before=0, rounds=1))
                        if modified:
                            await dispatch("record_ruling", dict(decision="增加一枚奖励骰", basis="约定奖励骰"))
                            await dispatch("request_modified_check", dict(skill="聆听", difficulty=1, edge=1))
                        else:
                            await dispatch("request_check", dict(skill="聆听", difficulty=1))
                        return "请进行聆听检定。"
                    rolls.append(json.loads(payload)["input"])
                    if dnd:
                        result = json.loads(payload)["check"]
                        assert result["total"] == max(result["dice"]) + 2
                        assert result["passed"] == (result["total"] >= 13)
                    else:
                        assert json.loads(payload)["keeper"]["combat"]["current"] == "pc"
                        assert (await dispatch("end_combat", dict(round=1)))["finished"]
                    if len(rolls) == 1:
                        raise ConnectionError("Simulated lost reply")
                    await dispatch("adjust_resource", dict(stat="MP", before=8, delta=-1))
                    await dispatch("inventory", dict(action="remove", item="封蜡"))
                    await dispatch("inventory", dict(action="add", item="蓝鹭徽章"))
                    for chain in ("短链", "长链"):
                        assert "id" in await dispatch("grant_prop", dict(destination="pc", name="银质怀表",
                                                                        description=chain, image=""))
                    await dispatch("give_clue", dict(name="旧邮戳", text="徽章背面刻着老邮局的徽记。"))
                    passed = json.loads(payload)["check"]["passed"]
                    if dnd:
                        return "你到达对岸。" if passed else "你停在了断桥边。"
                    return "你听见了门后的声响。" if passed else "雨声掩盖了门后的动静。"
            yield Host()
        monkeypatch.setattr(host, "open_host", simulated)
    entry = Path(__file__).resolve().parents[2] / "frontend/scripts/host-probe.py"
    with subprocess.Popen([os.environ["ARKHAM_HOST_BROWSER"], str(entry)],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                          encoding="utf8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as proc:
        for line in proc.stdout:
            method, url, body = json.loads(line)
            assert url in ("/table/host/connections", "/table/prop-art", "/table/library", "/table/library/verify", "/table/host", "/table/host/pair", "/table/host/revoke", "/table/host?campaign=trial")
            response = client.request(method, url, json=json.loads(body) if body else None)
            if url == "/table/host/revoke" and os.getenv("ARKHAM_HOST_LIVE") != "1":
                version[0] += 1
            if not response.is_success:
                print(method, url, response.status_code, response.json().get("detail"))
            print(json.dumps([response.status_code, response.json()]), file=proc.stdin, flush=True)
        assert proc.wait(10) == 0
    by_id = {s["id"]:s for s in client.get("/table/library").json()["sessions"]}
    saved = by_id["s"]
    assert by_id["second"]["state"]["actors"][0]["items"] == ["封蜡"]
    assert by_id["second"]["state"]["actors"][0]["stats"]["MP"] == 8
    kinds = ["action", "roll", "recap"]
    if os.getenv("ARKHAM_HOST_LIVE") != "1":
        kinds.insert(1, "query")
        kinds.append("action")
        assert by_id["second"]["hostCampaign"] == {"id": "trial", "name": "远航", "revision": 5}
        assert not by_id["second"].get("hostCheck") and not by_id["second"].get("hostPending")
        assert all(t.get("hostKind") != "roll" for t in by_id["second"]["turns"])
    if opening:
        kinds.insert(0, "action")
    assert [t.get("hostKind") for t in saved["turns"] if t.get("hostKind")] == kinds
    assert sum(t.get("role") == "assistant" and t.get("speaker") != "手动主持"
               for t in saved["turns"]) == len(kinds)
    result = next(t for t in saved["turns"] if t.get("hostKind") == "roll")
    assert len(result["hostDice"]) == (1 if dnd else 2) + int(modified)
    assert result["hostCheck"]["rules"] == ("D&D 5e" if dnd else "CoC 7")
    assert not saved.get("hostPending")
    if os.getenv("ARKHAM_HOST_LIVE") != "1":
        assert saved["state"]["actors"][0]["stats"]["MP"] == 6
        assert saved["state"]["actors"][0]["items"] == ["蓝鹭徽章"]
        assert len(saved["state"]["discoveries"]["旧邮戳"]) == 1
        assert len({p["id"] for p in saved["state"]["props"]}) == 2
        assert sum(1 for view in saved["state"]["propViews"].values() if view.get("back")) == 1
        assert rolls == [next(t["text"] for t in saved["turns"] if t.get("hostKind") == "roll")] * 2


def test_public_recall():
    history = host.public_history([
        dict(text="钥匙在塔顶", role="assistant", speaker="阿洛", before={"secret": "hidden"}),
        dict(text="钥匙 private", privateTo="player"), dict(text="钥匙 note", note=True),
        dict(text="钥匙 query", hostKind="query"),
        *[dict(text=f"钥匙 {n}", role="user") for n in range(6)],
        *[dict(text="下雨了", role="assistant") for _ in range(28)],
    ])
    page = host.recall(history, "钥匙", 0)
    assert len(page["records"]) == 6
    earlier = host.recall(history, "钥匙", page["before"])
    assert earlier["before"] is None
    assert earlier["records"] == [dict(text="钥匙在塔顶", role="assistant", speaker="阿洛",
                                         number=1, truncated=False)]
    assert host.recall(history, "阿洛", 0) == earlier
    assert "error" in host.recall(history, " ", 0)


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_old_commitment_and_cost(game):
    client, post, _, data = game
    library = client.get("/table/library").json()
    session = library["sessions"][0]
    actor = session["state"]["actors"][0]
    actor["stats"]["MP"] = 8
    actor["items"] = ["封蜡"]
    session["turns"] = [
        dict(role="assistant", text="阿洛说：交出封蜡并消耗一点 MP 后，我就把蓝鹭徽章交给你。"),
        dict(role="user", note=True, text="阿洛曾许诺红狼吊坠。"),
        dict(role="assistant", privateTo="player", text="阿洛曾许诺狐狸面具。"),
        *[dict(role="assistant", text=f"雨声持续了{i}分钟。") for i in range(28)],
    ]
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="user", hostKind="action", hostEvent=data["event"],
        text="请查回阿洛当时的承诺。我按约交出封蜡并支付一点 MP，阿洛也按约交付物品。请完成双方交换并告诉我拿到了什么。"))
    assert save(client, 2, "sessions", "s", session).is_success
    data["revision"] = 3
    assert post("start").is_success
    reply = post("turn")
    assert reply.is_success, reply.text
    result = reply.json()
    assert result["resources"]["MP"] == {"before": 8, "after": 7}
    assert {"action":"remove","item":"封蜡"} in result["inventory"]
    assert {"action":"add","item":"蓝鹭徽章"} in result["inventory"]
    assert "蓝鹭徽章" in result["text"]
    assert not any(word in result["text"] for word in ("红狼", "狐狸"))
    assert post("turn").json() == result


def test_branch_effects():
    import asyncio

    async def run():
        command = host.Command(action="start", branch="s", token=uuid4())
        seat = host.Seat(command, "generation", {"moduleId": "m"})
        seat.query = False
        seat.stats, seat.limits, seat.items = {"HP": 9}, {"HP": 10}, ["火柴"]
        seat.reply = {}
        adjust = dict(stat="HP", before=9, delta=-2)
        for invalid in (dict(adjust, stat="侦查"),dict(adjust, before=10),
                        dict(adjust, delta=True),dict(adjust, delta=3)):
            assert "error" in await seat.dispatch("adjust_resource", invalid)
        assert (await seat.dispatch("adjust_resource", adjust))["after"] == 7
        assert "error" in await seat.dispatch("adjust_resource", adjust)
        remove = dict(action="remove", item="火柴")
        assert "error" in await seat.dispatch("inventory", dict(remove, item="其他"))
        assert (await seat.dispatch("inventory", remove))["count"] == 0
        assert "error" in await seat.dispatch("inventory", remove)
        assert (await seat.dispatch("inventory", dict(action="add", item="灯")))["count"] == 1
        assert seat.items == ["火柴"]
        seat.items = ["火柴", "箭", "箭", "箭"]
        cost = dict(item="箭", before=3, amount=2)
        for bad in (dict(before=2), dict(amount=4), dict(amount=-1), dict(amount=True)):
            assert "error" in await seat.dispatch("consume_items", {**cost, **bad})
        assert (await seat.dispatch("consume_items", cost))["count"] == 1
        assert "error" in await seat.dispatch("inventory", dict(action="remove", item="箭"))
        seat.query = True
        assert "error" in await seat.dispatch("inventory", dict(action="add", item="书"))
        assert seat.stats["HP"] == 9 and seat.items == ["火柴", "箭", "箭", "箭"]
    asyncio.run(run())
