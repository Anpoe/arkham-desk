"""Two-storey house, cellar and branch-local yard."""

from contextlib import asynccontextmanager
from copy import deepcopy
import json
import sqlite3

import pytest
from fastapi import HTTPException

from backend.tests.test_prep_pipeline import pipeline as pipeline
from backend.services import atlas, exploration, prep_book
from backend.routers import table_host as host
from backend.tests.test_table_host import client as client, game as game, structured, save


def house():
    def room(i, name, x, y, floor=1, **kw):
        return atlas.Room(id=i, name=name, floor=floor, points=atlas.rectangle(x, y), **kw)

    def edge(i, a, b, **kw):
        return atlas.Passage(id=i, a=a, b=b, **kw)

    return atlas.Plan(
        start="hall",
        rooms=[
            room("hall", "大厅", 0, 0),
            room("library", "书房", 9, 0, event="调查书架", clue="夹层日记"),
            room("store", "储藏室", 0, 7),
            room("cellar", "地窖", 9, 0, -1, dark=True),
            room("upper", "书房", 0, 0, 2),
            room("hidden", "暗室", 18, 0, -1, private=True),
        ],
        links=[
            edge("west", "hall", "library"),
            edge("lock", "hall", "store", locked=True),
            edge("secret", "library", "cellar", secret=True, kind="stairs"),
            edge("up", "hall", "upper", kind="stairs"),
            edge("wall", "cellar", "hidden", kind="wall"),
        ],
        sourceId="keeper-secret-image",
        notes=["底图密码"],
    )


def board(plan=None, private=None, check=None):
    return exploration.Board(
        plan or house(),
        "v",
        private if private is not None else {},
        {"clues": []},
        check,
        [],
        "dnd",
    )


def act(b, action, target="", actor="pc", label="", budget=0):
    return b.act(action, b.version, actor, target, label, budget)


def test_house():
    b = board()
    assert not b.plan.issues()
    raw = json.dumps(b.view(), ensure_ascii=False)
    for s in (
        "keeper-secret",
        "底图密码",
        "储藏室",
        "地窖",
        "secret",
        "夹层日记",
        "暗室",
        "hidden",
        "调查书架",
    ):
        assert s not in raw
    assert "error" in act(b, "unlock", "lock")
    b.check = {"passed": False}
    assert "error" in act(b, "move", "upper")
    assert "error" in act(b, "unlock", "lock")
    assert json.dumps(b.view(), ensure_ascii=False) == raw
    b.check = {"passed": True}
    assert "error" not in act(b, "unlock", "lock")
    assert "error" in act(b, "move", "store")
    assert "储藏室" not in str(b.view())
    act(b, "open", "lock")
    assert b.here == "hall" and "储藏室" in str(b.view())
    act(b, "move", "upper")
    assert b.here == "upper"
    act(b, "move", "hall")
    act(b, "open", "west")
    act(b, "move", "library")
    assert b.here == "library"
    before = deepcopy(b.private)
    b = board(private=b.private, check={"passed": True})
    assert "error" not in act(b, "discover", "secret")
    assert "error" in act(b, "move", "cellar")
    assert "error" not in act(b, "trigger", "library")
    assert "error" in act(b, "trigger", "library")
    assert len(b.reply["clues"]) == 1
    with pytest.raises(HTTPException):
        b.guard({"text": "暗室中有怪物"})
    act(b, "open", "secret")
    act(b, "move", "cellar")
    b.private["npcs"] = {"rat": {"name": "老鼠"}, "ghost": {"name": "墙后幽灵"}}
    act(b, "place", "cellar", "rat")
    act(b, "place", "hidden", "ghost")
    assert "老鼠" not in str(b.view())
    act(b, "light", "cellar")
    assert "老鼠" in str(b.view()) and "墙后幽灵" not in str(b.view())
    act(b, "move", "library")
    assert "老鼠" not in str(b.view())
    act(b, "extend", label="侧院")
    yard = b.state["extra"][0]["room"]["id"]
    act(b, "move", yard)
    act(b, "marker", yard, label="石凳")
    act(b, "move", "library")
    resumed = board(private=json.loads(json.dumps(b.private)))
    act(resumed, "decorate", yard, label="草")
    assert resumed.here == "library"
    act(resumed, "extend", label="侧院")
    assert len(resumed.state["extra"]) == 1
    act(resumed, "move", yard)
    assert "石凳" in str(resumed.view())
    fork = board(private=before)
    assert "侧院" not in str(fork.view()) and "地窖" not in str(fork.view())
    assert "error" in act(fork, "open", "secret")
    assert "error" in act(resumed, "trigger", "library")


def test_obstacles_combat_and_costs():
    p = house()
    p.links[0].kind = "window"
    b = board(p)
    assert act(b, "route", "library")["cover"] == "partial"
    assert act(b, "route", "library")["inRange"] is None
    assert "error" in act(b, "move", "library")
    p.links[0].kind = "path"
    p.links[0].oneWay = True
    p.rooms[1].points = atlas.rectangle(9, 9)
    p.walls = [((8, 0), (8, 15))]
    assert not act(b, "route", "library")["sight"]
    assert "error" in act(b, "move", "library")
    p.walls = []
    p.grid = "square"
    p.scale = 5
    p.unit = "ft"
    b.private["combat"] = dict(id=1, round=1, current="pc")
    assert act(b, "route", "library", budget=40)["cost"] == 45
    assert "error" in act(b, "move", "library", budget=40)
    assert "error" not in act(b, "move", "library", budget=45)
    assert "error" in act(b, "move", "hall", budget=90)
    p.rooms[0].required = True
    p.start = "library"
    assert p.issues()
    p.links[0].kind = "stairs"
    assert p.issues()
    p.links[0].b = "absent"
    assert p.issues()


def test_text_sketch_and_vtt():
    text = "大厅通往书房。大厅有上锁的门通往储藏室。书房有暗门，经楼梯通往地下室。大厅通过楼梯通往二楼卧室。"
    p = atlas.build(dict(source=text))
    assert len(p.rooms) == 5
    assert {r.floor for r in p.rooms} == {-1, 1, 2}
    assert any(d.locked for d in p.links) and any(d.secret for d in p.links)
    assert not p.issues()
    meta = dict(
        map_id="v",
        pixel_width=1000,
        pixel_height=800,
        data=dict(
            pixels_per_grid=50,
            grid_offset=dict(x=10, y=15),
            line_of_sight=[[dict(x=1, y=2), dict(x=3, y=4)]],
            lights=[dict(position=dict(x=1, y=1), range=4)],
            portals=[dict(bounds=[dict(x=5, y=6), dict(x=6, y=6)], closed=True)],
        ),
    )
    p = atlas.build(
        dict(source=text),
        meta,
        [
            dict(name="大厅", box=[0.1, 0.2, 0.3, 0.3], legend="北门待核对"),
            dict(name="机关密码", box=[0.7, 0.7, 0.1, 0.2]),
        ],
    )
    assert p.pixels == 50 and p.offset == (10, 15) and p.lights and p.walls
    assert p.rooms[0].points[0] == pytest.approx((1.8, 2.9))
    assert "机关密码" not in str(board(p).view())
    assert "北门待核对" not in str(board(p).view())
    sketch = atlas.build(
        dict(source="大厅可能通往书房。"), None, [dict(name="书房", box=[0.5, 0.5, 0.2, 0.1])]
    )
    assert sketch.links[0].uncertain and not board(sketch).view()["links"]
    assert atlas.build(dict(source="他从车上下来。")) is None
    twin = atlas.build(dict(source="一楼书房通往大厅。二楼书房通往卧室。"))
    assert {r.floor for r in twin.rooms if r.name == "书房"} == {1, 2}


def test_ai_evidence_conflict():
    chapter = prep_book.Chapter(
        rules="CoC 7",
        notes=[],
        sites=[dict(name="东厢", quote="东厢", entrance=True), dict(name="西厢", quote="西厢")],
        routes=[
            dict(origin="东厢", destination="西厢", quote="东厢通西厢", kind="door"),
            dict(origin="东厢", destination="西厢", quote="门反锁", kind="door", locked=True),
        ],
    )
    with pytest.raises(ValueError):
        prep_book.verify(chapter, "缺少出处", "coc")
    prep_book.verify(chapter, "东厢通西厢，门反锁", "coc")
    p = atlas.from_chapters([({"page": 4}, chapter)], "")
    assert p.links[0].uncertain and p.notes
    assert not board(p).view()["links"]


def test_versions_backup():
    db = sqlite3.connect(":memory:")
    p = house()
    a = atlas.save(db, "owner", "m", p)
    p.rooms[0].name = "新入口"
    b = atlas.save(db, "owner", "m", p)
    db.commit()
    restored = sqlite3.connect(":memory:")
    db.backup(restored)
    assert atlas.load(restored, "owner", "m", a).rooms[0].name == "大厅"
    assert atlas.load(restored, "owner", "m", b).rooms[0].name == "新入口"
    assert not atlas.load(db, "other", "m", a)
    assert not atlas.load(db, "owner", "other", a)


@pytest.mark.parametrize("game", ["大厅"], indirect=True)
def test_http_host_turn_replay_and_pin(game, monkeypatch):
    client, post, event, data = game
    endpoint = "/table/exploration"
    plan = house()
    module = dict(title="老宅", system="coc", entries=[dict(kind="场景", name="大厅", text="抵达")])

    def publish():
        res = client.post(endpoint, json=dict(module="m", action="save", plan=plan.model_dump()))
        assert res.is_success, res.text
        assert "no-store" in res.headers["Cache-Control"]
        module["mapVersion"] = res.json()["version"]
        assert save(client, data["revision"], "modules", "m", module).is_success
        data["revision"] += 1

    publish()
    calls = []

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Host:
            @structured
            async def turn(self, payload):
                info = json.loads(payload)["exploration"]
                calls.append(info)
                assert "explore_map" in tools
                args = dict(
                    actor="pc",
                    action="open",
                    target="west",
                    version=info["version"],
                    label="",
                    budget=0,
                )
                if len(calls) == 1:
                    assert "error" in await dispatch("explore_map", dict(args, version="wrong"))
                    assert "error" not in await dispatch("explore_map", args)
                    await dispatch("inventory", dict(action="add", item="铜币"))
                    return "门开了。"
                assert info["name"] == "大厅" and info["links"][0]["opened"]
                return "继续前行。"

        yield Host()

    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("开门")
    result = post("turn")
    assert result.is_success, result.text
    first = result.json()
    assert first["inventory"] and "书房" in str(first) and "暗室" not in str(first)
    assert "keeper-secret" not in str(first)
    assert post("turn").json() == first and len(calls) == 1
    event.accept(first)
    assert post("stop").is_success
    plan.rooms[0].name = "新版大厅"
    publish()
    assert post("start").is_success
    event("再看")
    result = post("turn")
    assert result.is_success, result.text
    assert calls[0]["version"] == calls[1]["version"]


def test_vtt_faces_portals():
    def line(*pairs):
        return [dict(x=x, y=y) for x, y in pairs]

    data = dict(
        line_of_sight=[
            line((0, 0), (12, 0), (12, 6), (0, 6), (0, 0)),
            line((6, 0), (6, 2)),
            line((6, 4), (6, 6)),
        ],
        portals=[dict(bounds=line((6, 2), (6, 4)), closed=True)],
    )
    p = atlas.build({}, dict(map_id="vtt", data=data))
    assert len(p.rooms) == 2 and len(p.links) == 1
    b = board(p)
    assert len(b.view()["rooms"]) == 1
    act(b, "open", p.links[0].id)
    assert len(b.view()["rooms"]) == 2
    act(b, "move", p.rooms[1].id)
    assert b.here == p.rooms[1].id


@pytest.mark.parametrize("game", ["大厅"], indirect=True)
def test_bound_roll_and_fork(game, monkeypatch):
    client, post, event, data = game
    p = house()
    p.links[1].skill = "聆听"
    result = client.post(
        "/table/exploration", json=dict(module="m", action="save", plan=p.model_dump())
    ).json()
    module = dict(
        title="老宅",
        system="coc",
        entries=[dict(kind="场景", name="大厅", text="抵达")],
        mapVersion=result["version"],
    )
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Host:
            @structured
            async def turn(self, payload):
                d = json.loads(payload)
                info = d["exploration"]
                args = dict(
                    actor="pc",
                    action="attempt",
                    target="lock",
                    version=info["version"],
                    label="unlock",
                    budget=0,
                )
                if d["kind"] == "action":
                    assert "error" not in await dispatch("explore_map", args)
                    await dispatch("request_check", dict(skill="聆听", difficulty=2))
                    return "聆听锁芯"
                assert info["attempt"]["target"] == "lock"
                assert "error" in await dispatch(
                    "explore_map", dict(args, action="break", target="west")
                )
                assert "error" not in await dispatch("explore_map", dict(args, action="unlock"))
                return "锁已打开。"

        yield Host()

    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("开锁")
    first = post("turn").json()
    event.accept(first)
    event("聆听 · 困难检定（技能 50） · D100 23 / 目标 25 · 困难成功", "roll")
    second = post("turn").json()
    assert not any(x["locked"] for x in second["exploration"]["links"])
    assert post("turn").json() == second
    event.accept(second)
    old = client.get("/table/library").json()["sessions"][0]
    fork = dict(old, parentId="s", branchAt=4, turns=old["turns"][:3])
    assert save(client, data["revision"], "sessions", "fork", fork).is_success
    data["revision"] += 1
    with host.closing(host.table_data.connect(False)) as db:

        def last(branch):
            row = db.execute(
                "SELECT state FROM keeper_history WHERE branch=? ORDER BY position DESC LIMIT 1",
                (branch,),
            ).fetchone()
            return json.loads(row[0])["exploration"]

        assert not last("s")["doors"]["lock"]["locked"]
        assert last("fork")["doors"] == {}
        assert last("fork")["version"] == last("s")["version"]


def test_once_only_damage_and_reward():
    p = house()
    p.rooms[0].damage = 2
    p.rooms[0].reward = "铜钥匙"
    b = board(p, check={"passed": True})
    b.stats = {"HP": 7}
    assert "error" not in act(b, "trigger", "hall")
    assert b.reply["resources"]["HP"] == dict(before=7, after=5)
    assert b.reply["inventory"] == [dict(action="add", item="铜钥匙")]
    again = board(p, private=b.private, check={"passed": True})
    again.stats = {"HP": 5}
    assert "error" in act(again, "trigger", "hall")
    assert again.reply == {"clues": []}


def test_step_aim_walls_and_turn_budget():
    p = house()
    p.scale = 5
    p.grid = "square"
    p.walls = [((4, 0), (4, 4))]
    b = board(p)
    b.private["npcs"] = {"foe": dict(name="埋伏者")}
    act(b, "place", "hall", "foe")
    b.positions["foe"] = (5, 2)
    assert "埋伏者" not in str(b.view())
    assert "error" in act(b, "step", "hall", label="5,1")
    assert act(b, "aim", "foe", budget=50)["cover"] == "full"
    p.walls = []
    b.private["combat"] = dict(current="pc", round=1, id=4)
    assert "error" not in act(b, "step", "hall", label="2,1", budget=5)
    assert "error" in act(b, "step", "hall", label="2,2", budget=5)
    assert not act(b, "aim", "foe", budget=10)["inRange"]
    assert act(b, "aim", "foe", budget=15)["inRange"]
    assert "error" in act(b, "step", "hall", label="NaN,1", budget=100)


def test_map_api_reuse_private_and_paint(client, monkeypatch):
    from backend.routers import table, table_maps
    import io
    import base64
    from PIL import Image

    path = "/table/exploration"
    body = dict(
        module="draft",
        action="prepare",
        background=True,
        draft=dict(id="draft", source="大厅通往书房。"),
    )
    with monkeypatch.context() as isolated:
        isolated.setattr(table_maps,"metadata",lambda *_:dict(map_id="sheet",pixel_width=800,pixel_height=600))
        unrelated = dict(id="draft", source="大厅通往地下室。", assets=[dict(id="sheet", kind="map")])
        assert client.post(path,json=dict(body, draft=unrelated)).json() == {"version": None}
    prepared = client.post(path, json=body).json()
    assert set(prepared) == {"version"} and prepared["version"]
    again = client.post(path, json=dict(body, **prepared)).json()
    assert again["reused"]
    assert (
        client.post(path, json=dict(module="elsewhere", action="load", **prepared)).status_code
        == 404
    )
    assert "书房" not in client.get("/table/library").text
    monkeypatch.setattr(
        table,
        "read_model",
        lambda _: dict(mode="custom", baseUrl="https://local.invalid", apiKey=""),
    )
    monkeypatch.setenv("ARKHAM_MAP_IMAGE_MODEL", "fixture")
    image = io.BytesIO()
    Image.new("RGB", (120, 120), "brown").save(image, "PNG")

    class Fake:
        def __init__(self, timeout):
            assert timeout == 45

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, url, headers, json):
            assert "书房" not in str(json) and "房间" not in str(json)
            return self

        def raise_for_status(self):
            pass

        def json(self):
            return dict(data=[dict(b64_json=base64.b64encode(image.getvalue()).decode())])

    monkeypatch.setattr(table_maps.httpx, "AsyncClient", Fake)
    resp = client.post(path + "/paint", json=dict(prompt="胡桃木", approved=True))
    assert resp.is_success, resp.text
    assert Image.open(io.BytesIO(base64.b64decode(resp.json()["tile"]))).size == (64, 64)
    from backend.routers.table_data import connect
    from backend.services import keeper_store
    from contextlib import closing

    art = "a" * 32
    query = dict(branch="story", art=art)
    state = dict(exploration=dict(version="v", tokens={"pc": "yard"}, styles={}, art={"yard": art}))
    with closing(connect()) as db, db:
        keeper_store.schema(db)
        db.execute(
            "INSERT INTO keeper_history VALUES(?,?,?,?,?,?)",
            ("one", "story", "m", 5, "anchor", json.dumps(state)),
        )
    dest = path + "/material"
    assert not client.post(dest, json=query).json()["tile"]
    assert client.post(dest, json=dict(query, branch="other", approved=True)).status_code == 409
    original = Fake.post

    async def late(self, **kwargs):
        with closing(connect()) as db, db:
            state["exploration"]["tokens"]["pc"] = "hall"
            db.execute(
                "UPDATE keeper_history SET state=? WHERE branch='story'", (json.dumps(state),)
            )
        return await original(self, **kwargs)

    async def delayed(self, url, **kwargs):
        return await late(self, url=url, **kwargs)

    monkeypatch.setattr(Fake, "post", delayed)
    assert client.post(dest, json=dict(query, approved=True)).json()["tile"] == resp.json()["tile"]
    assert client.post(dest, json=query).status_code == 409
    with closing(connect()) as db, db:
        state["exploration"]["tokens"]["pc"] = "yard"
        db.execute("UPDATE keeper_history SET state=? WHERE branch='story'", (json.dumps(state),))
    monkeypatch.setattr(Fake, "post", original)
    monkeypatch.setattr(Fake, "json", lambda _: {"data": []})
    assert client.post(dest, json=dict(query, approved=True)).json()["tile"] == resp.json()["tile"]
    assert client.post(path + "/paint", json=dict(prompt="砂岩", approved=True)).status_code == 502
    assert client.post(path, json=dict(body, **prepared)).json()["version"] == prepared["version"]


def test_map_launch_private(pipeline):
    from backend.tests.test_prep_pipeline import TEXT, ACTOR
    from uuid import uuid4

    c, calls, create = pipeline
    url, task = create(TEXT + "大厅通往书房。书房有暗门，经楼梯通往地下室。")
    assert task["state"] == "completed" and task["card"]["mapReady"]
    assert "地下室" not in str(task)
    team = dict(version=task["version"], members=[dict(actor=ACTOR, updated=None)])
    preview = c.post(url + "/launch", json=team).json()
    team.update(confirmation=preview["confirmation"])
    launched = c.post(url + "/launch", json=team).json()
    data = c.get("/table/library").json()
    shell = next(m for m in data["modules"] if m["id"] == launched["module"])
    assert "地下室" not in str(shell) and "mapVersion" not in shell
    user = host.CurrentUser("one", "one", "admin")
    _, _, module = host.snapshot(
        user,
        host.Command(
            branch=launched["branch"], action="start", token=uuid4(), revision=data["revision"]
        ),
    )
    with host.closing(host.table_data.connect(False)) as db:
        plan = atlas.load(db, user.id, shell["id"], module["mapVersion"])
        assert "地下室" in str(plan) and "地下室" not in str(board(plan).view())


def test_detour_and_corner():
    p = house()
    p.grid = "square"
    p.scale = 5
    p.rooms[0].points = atlas.rectangle(0, 0, 8, 8)
    p.walls = [((4.5, 0), (4.5, 5.5))]
    b = board(p)
    assert "error" in act(b, "step", "hall", label="6,4", budget=10)
    result = act(b, "step", "hall", label="6,4", budget=50)
    assert result["cost"] > 10 and (5, 6) in result["path"]
    p.walls = [((4.5, 3.5), (4.5, 4.5))]
    b = board(p)
    assert "error" in act(b, "step", "hall", label="5,5", budget=5)
    assert act(b, "step", "hall", label="5,5", budget=10)["cost"] == 10

def test_narrative_does_not_generate_a_map(game, monkeypatch):
    _, post, event, _ = game
    monkeypatch.setattr(atlas, "build", lambda *_: pytest.fail("unexpected map inference"))

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Host:
            @structured
            async def turn(self, payload):
                assert "exploration" not in json.loads(payload)
                await dispatch("set_scene", dict(scene="北城区 · 书房"))
                return "信上提到了地下室。"

        yield Host()

    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    event("和学生说话")
    response = post("turn")
    assert response.is_success and "exploration" not in response.json()


def test_pinned_map_respects_location_and_narrative(game, monkeypatch):
    client, post, event, data = game
    version = client.post("/table/exploration", json=dict(
        module="m", action="save", plan=house().model_dump())).json()["version"]
    module = dict(title="老宅", system="coc", entries=[dict(kind="场景", name="大厅", text="抵达")],
                  mapVersion=version)
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3

    @asynccontextmanager
    async def fake(tools, dispatch, instructions):
        class Host:
            @structured
            async def turn(self, payload):
                context = json.loads(payload)
                inspect = dict(actor="pc", action="inspect", target="", version="", label="", budget=0)
                if context["input"] == "听课":
                    assert "exploration" not in context
                    assert "error" in await dispatch("explore_map", inspect)
                elif context["input"] == "进入大厅探索":
                    await dispatch("set_scene", dict(scene="老宅 · 大厅"))
                    assert (await dispatch("explore_map", inspect))["name"] == "大厅"
                return "窗外传来雨声。"

        yield Host()

    monkeypatch.setattr(host, "open_host", fake)
    assert post("start").is_success
    for text in ("听课", "进入大厅探索", "和朋友聊天"):
        event(text)
        response = post("turn")
        assert response.is_success, response.text
        reply = response.json()
        if text == "进入大厅探索":
            assert reply["exploration"]["scene"] == "老宅 · 大厅"
        else:
            assert "exploration" not in reply
        event.accept(reply)
