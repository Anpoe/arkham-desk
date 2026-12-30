from contextlib import asynccontextmanager
import json

from backend.routers import table_host as host
from backend.services import host_props
from backend.tests.test_table_host import client as client, game as game, save, structured


def test_watch_checkpoint(game, monkeypatch):
    client, post, event, data = game
    secret = "表盖内刻有一行微小的北塔编号七三九"
    module = dict(
        title="失踪钟表匠",
        system="coc",
        entries=[
            dict(id="hall", kind="场景", name="钟楼", text="柜台上有两枚怀表。"),
            dict(id="code", kind="线索", name="刻字", text=secret, secret=True),
        ],
        assets=[
            dict(id="front", kind="gallery", entryId="hall", public=True, digest="a" * 64),
            dict(id="back", kind="gallery", entryId="code", public=True, digest="b" * 64),
        ],
    )
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Model:
            @structured
            async def turn(self, payload):
                calls.append(payload)
                assert "props" not in json.loads(payload)
                args = dict(destination="pc", name="银质怀表", description="短链", image="image1")
                for invalid in ("image2", "back", "https://invalid"):
                    assert "error" in await dispatch("grant_prop", dict(args, image=invalid))
                assert "id" in await dispatch("grant_prop", args)
                assert "error" in await dispatch("grant_prop", args)
                assert "id" in await dispatch(
                    "grant_prop", dict(args, description="长链", image="")
                )
                return "你收下了两枚怀表。"

        yield Model()

    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("收下怀表")
    answer = post("turn").json()
    assert post("replay").json() == answer and len(calls) == 1
    assert secret not in json.dumps(answer, ensure_ascii=False)
    short, long = [c["grant"] for c in answer["propChanges"]]
    assert short["art"] == dict(id="front", kind="gallery", digest="a" * 64)
    assert "art" not in long and short["id"] != long["id"]
    assert short["origin"] == long["origin"] == data["event"]
    event.accept(answer)
    session = client.get("/table/library").json()["sessions"][0]
    state = session["state"]
    assert state["actors"][0]["items"] == ["封蜡"]
    state["actors"].append(dict(id="mate", name="乙", items=[], stats={}))
    state["props"] = [short, long]
    reply = {}
    props = host_props.Props(state, reply)
    args = dict(id=short["id"], source="pc", destination="ally1")
    for invalid in (dict(id="银质怀表"), dict(source="ally1"), dict(destination="ally2")):
        assert "error" in props.act("transfer_prop", {**args, **invalid}, {})
    assert not reply
    assert props.act("transfer_prop", args, {})["holder"] == "ally1"
    assert "error" in props.act("transfer_prop", args, {})
    assert reply["propChanges"] == [dict(id=short["id"], before="pc", owner="mate")]
    state["props"][0] = dict(short, owner="mate")
    assert save(client, data["revision"], "sessions", "s", session).is_success
    restored = client.get("/table/library").json()["sessions"][0]["state"]
    assert restored["props"] == [dict(short, owner="mate"), long]
    assert secret not in json.dumps(restored, ensure_ascii=False)
    restored["actors"].reverse()
    assert [p["holder"] for p in host_props.Props(restored, {}).public] == ["pc", "ally1"]
    restored["props"].append(short)
    assert "error" in host_props.Props(restored, {}).act("transfer_prop", args, {})
