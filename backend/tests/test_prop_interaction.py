from contextlib import asynccontextmanager
import json
from uuid import uuid4

import pytest
from fastapi import HTTPException

from backend.routers import table_host as host
from backend.services import host_props, prop_actions, keeper
from backend.tests.test_table_host import client as client, game as game, save, structured


def state(count=1):
    return dict(
        scene="旧宅",
        actors=[dict(id="a", name="甲", items=["电池"]), dict(id="b", name="乙")],
        props=[
            dict(
                id=f"p{i}",
                origin="received",
                name="银质怀表",
                description=f"链条{i}",
                owner="a",
                template="item-v1",
            )
            for i in range(count)
        ],
    )


def action(**kw):
    return dict(
        dict(branch="s", id="p0", owner="a", version="received", kind="inspect", value="观察"), **kw
    )


def panel(**kw):
    return dict(
        dict(
            id="p0",
            kind="watch",
            text="盖内有一排细小刻字。",
            mode="dialog",
            script="",
            image="",
            html="",
            secret="",
            channels="",
        ),
        **kw,
    )


def test_large_inventories():
    reply = dict(event="e")
    props = host_props.Props(state(1300), reply)
    assert props.find("", 0)["total"] == 1300
    assert len(props.find("", 0)["items"]) == 12
    assert props.find("", 1296)["next"] is None
    assert props.find("链条1299", 0)["items"][0]["id"] == "p1299"
    assert "error" in props.find("", -1)
    for i in range(12):
        assert props.act(
            "grant_prop", dict(name="戒指", description=str(i), destination="pc", image=""), {}
        )["id"]
    assert (
        props.act("transfer_prop", dict(id="p1299", source="pc", destination="ally1"), {})["holder"]
        == "ally1"
    )


def test_devices():
    session = dict(state=state(), id="s")
    prop = session["state"]["props"][0]
    reply = {}
    props = host_props.Props(session["state"], reply)
    private = {}
    encounter = keeper.Encounter(private, {}, None)
    assert prop_actions.present(
        props, panel(kind="lock", text="一只保险箱", secret="2564"), {}, encounter, "旧宅", False
    )["updated"]
    assert "2564" not in json.dumps(reply)
    prop["panel"] = reply.pop("propChanges")[0]["panel"]

    def bind(**kw):
        data = {}
        prop_actions.bind(
            props, session, dict(hostKind="action", propAction=action(**kw)), private, data
        )
        return data["propAction"]

    for bad in [
        dict(version="old"),
        dict(id="wrong"),
        dict(owner="b"),
        dict(branch="other"),
        dict(kind="listen"),
    ]:
        with pytest.raises(HTTPException):
            bind(**bad)
    assert not bind(kind="unlock", value="0000")["matched"]
    assert bind(kind="unlock", value="2564")["matched"]
    assert prop_actions.present(
        props,
        panel(kind="radio", text="收音机", channels="99.2|台风预警"),
        {},
        encounter,
        "旧宅",
        False,
    )["updated"]
    prop["panel"] = reply.pop("propChanges")[0]["panel"]
    with pytest.raises(HTTPException):
        bind(kind="listen", value="99.3")
    assert not reply
    bind(kind="listen", value="99.2")
    assert reply["inventory"] == [dict(item="电池", action="remove")]
    session["state"]["scene"] = "外海"
    with pytest.raises(HTTPException):
        bind(kind="listen", value="99.2")


@pytest.mark.parametrize("passed", [True, False])
def test_prop_roll_and_replay(game, monkeypatch, passed):
    client, post, _, data = game
    s = client.get("/table/library").json()["sessions"][0]
    s["state"]["props"] = state(36)["props"]
    s["state"]["actors"][0]["id"] = "a"

    def commit():
        assert save(client, data["revision"], "sessions", "s", s).is_success
        data["revision"] += 1

    commit()
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Host:
            @structured
            async def turn(self, payload):
                ctx = json.loads(payload)
                assert ctx["propAction"]["id"] == "p32" and len(ctx["props"]) == 12
                calls.append(ctx["kind"])
                if ctx["kind"] == "action":
                    await dispatch("request_check", dict(skill="聆听", difficulty=2))
                    return "请检定。"
                assert ctx["check"]["passed"] == passed
                res = await dispatch("present_prop", panel(id="p32"))
                clue = await dispatch("give_clue", dict(name="刻字", text="北塔"))
                assert ("error" in res) == ("error" in clue) == (not passed)
                return "你看见刻字。" if passed else "你听不清。"

        yield Host()

    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success

    def turn(**kw):
        data["event"] = s["hostPending"] = str(uuid4())
        s["turns"].append(dict(hostEvent=s["hostPending"], **kw))
        commit()
        response = post("turn")
        assert response.is_success, response.text
        assert post("replay").json() == response.json()
        answer = response.json()
        s.pop("hostPending")
        s["turns"].append(dict(role="assistant", text=answer["text"], propIds=["p32"]))
        return answer

    first = turn(role="user", hostKind="action", text="检查怀表", propAction=action(id="p32"))
    s["hostCheck"] = first["check"]
    commit()
    result = turn(
        role="system",
        hostKind="roll",
        speaker="掷骰",
        hostCheck=s.pop("hostCheck"),
        text="聆听 · 困难检定（技能 50） · D100 "
        + ("23 / 目标 25 · 困难成功" if passed else "73 / 目标 25 · 失败"),
        hostDice=[20 if passed else 70, 3],
    )
    assert result["propId"] == "p32"
    assert len(result["clues"]) == int(passed)
    assert bool(result.get("propChanges")) == passed
    assert calls == ["action", "roll"]


def test_trade():
    session = dict(state=state(), id="s")
    session["state"]["actors"][0]["items"] = ["银币"] * 3
    reply = {}
    props = host_props.Props(session["state"], reply)
    line = "电池|2|1|银币"
    assert prop_actions.present(
        props, panel(kind="shop", text=line), {}, keeper.Encounter({}, {}, None), "旧宅", False
    )["updated"]
    session["state"]["props"][0]["panel"] = reply.pop("propChanges")[0]["panel"]
    for invalid in ["电池|1|1|银币", "电池|2|2|银币"]:
        with pytest.raises(HTTPException):
            prop_actions.bind(
                props,
                session,
                dict(hostKind="action", propAction=action(kind="buy", value=invalid)),
                {},
                {},
            )
    prop_actions.bind(
        props, session, dict(hostKind="action", propAction=action(kind="buy", value=line)), {}, {}
    )
    assert reply["inventory"] == [
        dict(item="银币", action="remove", amount=2),
        dict(item="电池", action="add"),
    ]
    assert reply["propChanges"][0]["panel"]["text"] == "电池|2|0|银币"


def test_no_image_credentials_in_keeper(monkeypatch):
    monkeypatch.setenv("ARKHAM_PROP_IMAGE_KEY", "private")
    from backend.services.host_runtime import host_environment

    assert "ARKHAM_PROP_IMAGE_KEY" not in host_environment()
