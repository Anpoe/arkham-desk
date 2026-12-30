import json
import sqlite3
import pytest
from fastapi import HTTPException
from backend.services import prep_maps as maps, atlas, exploration
from backend.services.prep_map_survey import convert, Survey


def hospital():
    return atlas.Plan(
        start="hall",
        rooms=[
            atlas.Room(id="hall", name="接待台", points=atlas.rectangle(0, 0), source="大厅"),
            atlas.Room(
                id="file",
                name="绝密档案室",
                points=atlas.rectangle(6, 0),
                source="档案室",
                required=True,
            ),
        ],
        links=[
            atlas.Passage(id="N", a="hall", b="file", locked=True, key="铜钥匙", source="北门"),
            atlas.Passage(id="S", a="hall", b="file", kind="window", source="窗户"),
        ],
    )


def test_trial_secret_key_and_private_bits():
    p = hospital()
    p.rooms[1].reward = "铜钥匙"
    assert any("钥匙" in x for x in maps.exercise(p)["errors"])
    p.rooms[0].reward = "铜钥匙"
    p.links[0].secret = True
    p.links[0].skill = "侦查"
    result = maps.exercise(p)
    assert not result["errors"]
    assert len(result["player"]["links"]) == 1
    assert p.links[0].locked
    assert not any(
        x in json.dumps(result["player"], ensure_ascii=False)
        for x in ("绝密", "铜钥匙", "接待台", "侦查")
    )


def test_cross_floor_and_restore():
    db = sqlite3.connect(":memory:")
    t = dict(draft_id="draft")
    p = hospital()
    p.links[0].locked = False
    sheets = {}
    for i in ("A", "B"):
        if i == "B":
            p.rooms[1].required = False
            p.walls = [((5, 0), (5, 4))]
            p.links = []
        v = atlas.save(db, "kp", "draft", p)
        sheets[i] = dict(plan_version=v, enabled=True, issues=[], exits=[])
    sheets["A"]["exits"].append(
        dict(
            room="hall",
            target="B",
            destination="hall",
            evidence="楼梯",
            one_way=False,
            locked=False,
            secret=False,
            key="",
            skill="",
        )
    )
    m = dict(default="A", sheets=sheets)
    plan = maps.combine(db, "kp", t, m)
    v = atlas.save(db, "kp", "draft", plan)
    assert not atlas.load(db, "other", "draft", v)
    assert not atlas.load(db, "kp", "wrong", v)
    plan = atlas.load(db, "kp", "draft", v)
    state = {}
    b = exploration.Board(plan, v, state, {}, None, [], "coc")
    stairs = plan.links[-1]
    assert not b.operate("open", b.here, plan.links[0].id, "pc", False)
    assert b.blocked((2, 1), (8, 1), 2) and not b.blocked((2, 1), (8, 1), 1)
    b.move(b.here, stairs.b, "pc", False, 0)
    assert b.here == stairs.b
    b = exploration.Board(plan, v, state, {}, None, [], "coc")
    b.move(b.here, stairs.a, "pc", False, 0)
    assert b.here == stairs.a and b.door(plan.links[0])["opened"]
    sheets["A"]["exits"][0]["destination"] = "unknown"
    with pytest.raises(HTTPException):
        maps.combine(db, "kp", t, m)


def test_dense_scan_evidence():
    row = dict(width=800, height=400, sourceIssues=[])
    sites = [
        dict(
            number=str(i),
            label="病房",
            polygon=atlas.rectangle(i % 10 / 10, i // 10 / 10, 0.07, 0.07),
            evidence="图号" + str(i),
        )
        for i in range(72)
    ]
    survey = Survey(purpose="探索", sites=sites, start="0")
    plan = convert(row, survey.model_dump())
    assert len(plan.rooms) == 72 and not plan.links
    assert row["sourceIssues"]
    sites[1]["number"] = "0"
    assert convert(row, dict(sites=sites, purpose="探索")) is None


def test_battle_spawn_and_obstacle():
    scene = dict(
        publicMap="map:a",
        units=[dict(x=10, y=10), dict(x=80, y=90)],
        grid=dict(
            source="map:a",
            mode="strict",
            scale=5,
            unit="英尺",
            w=10,
            h=10,
            ox=0,
            oy=0,
            blocked=[],
            rough=[],
            cover=[],
            walls=[],
        ),
    )
    assert maps.battle_check(scene) == "可用"
    scene["grid"]["blocked"] = [11]
    assert maps.battle_check(scene) == "部署冲突"
    scene.pop("publicMap")
    assert maps.battle_check(scene) == "待核公开范围"


def test_real_battle_projection():
    scene = dict(
        id="board",
        name="地下遭遇",
        ready=True,
        trigger="进入地窖",
        media=["map:hospital"],
        kind="battle",
        publicMap="map:hospital",
        units=[
            dict(side="玩家", x=10, y=10),
            dict(side="敌方", x=80, y=90, hidden=True, entry="secret"),
        ],
        grid=dict(
            source="map:hospital",
            mode="strict",
            scale=5,
            unit="英尺",
            w=10,
            h=10,
            ox=0,
            oy=0,
            blocked=[],
            rough=[],
            cover=[],
            walls=[],
        ),
    )
    response = maps.battle_preview(scene)
    assert len(response["units"]) == 1 and "secret" not in json.dumps(response)


def test_twin_rooms_and_separate_doors():
    from backend.services.prep_book import Chapter

    c = Chapter(
        rules="CoC 7",
        notes=[],
        sites=[dict(name="病房", site_id=x, quote=x) for x in ["01", "02"]],
        routes=[
            dict(
                origin="病房",
                destination="病房",
                origin_id="01",
                destination_id="02",
                passage_id=k,
                quote=k,
                kind="door",
            )
            for k in ["N", "S"]
        ],
    )
    p = atlas.from_chapters([({"page": 1}, c)], "")
    assert len(p.rooms) == len(p.links) == 2 and not p.issues()


def test_library_snapshot_and_scene_scope(monkeypatch):
    from types import SimpleNamespace
    from backend.routers import table_maps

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
    module = dict(resources=[dict(kind="map", id=k, name="医院") for k in ["old", "new"]])
    before = json.dumps(data)
    monkeypatch.setattr(table_maps, "metadata", lambda user, k: dict(data=data, map_id=k))
    db = sqlite3.connect(":memory:")
    t = dict(id="t", draft_id="draft", spec=dict(module="src", allow_map=True))
    book = {}
    m = maps.compile_set(db, SimpleNamespace(id="u"), t, module, book, {}, None)
    assert len(m["sheets"]) == 2 and not m["default"]
    r = m["sheets"]["library-old"]
    p = maps.load(db, "u", t, r)
    assert len(p.rooms) == 2 and len(p.links) == 1 and p.walls and not maps.exercise(p)["errors"]
    assert json.dumps(data) == before
    assert maps.find(db, "u", t)["version"] == book["mapSetVersion"]
    maps.verify(db, "u", t, book)


def test_vector_crop_excludes_off_sheet_strokes():
    from backend.services.prep_map_survey import lines

    asset = dict(spread=False, box=[0.25, 0.25, 0.5, 0.5], rotation=90)
    page = dict(strokes=[[[0.25, 0.25], [0.75, 0.25]], [[0, 0], [0.9, 0.9]]])
    assert lines(asset, page) == [[[1, 0], [1, 1]]]
    assert lines({**asset, "spread": True}, page) == []


def test_approval_required_for_battle(monkeypatch):
    from backend.services import prep_launch

    db = sqlite3.connect(":memory:")
    book = dict(
        entries=[dict(id="enemy", name="守卫", kind="人物")],
        handoffScope=dict(map=True),
        archiveRefs={"n": "enemy"},
        card={},
        scenePlans=[],
        pendingAssets=[],
    )
    module = dict(resources=[dict(kind="map", id="floor", public=True)])
    monkeypatch.setattr(prep_launch, "load_book", lambda *_: book)
    monkeypatch.setattr(maps.tasks, "read_module", lambda *_: module)
    r = dict(library_map_id="floor", snapshot=dict(map_id="floor"), scenes=[])
    scene = dict(
        id="battle",
        name="地下遭遇",
        ready=True,
        trigger="进入地窖",
        entries=["n"],
        media=["map:floor"],
        kind="battle",
        units=[
            dict(side="玩家", x=10, y=10),
            dict(side="敌方", x=80, y=90, hidden=True, entry="n"),
        ],
        grid=dict(
            source="map:floor",
            mode="strict",
            scale=5,
            unit="英尺",
            w=10,
            h=10,
            ox=0,
            oy=0,
            blocked=[],
            rough=[],
            cover=[],
            walls=[],
        ),
    )
    m = dict(scenes=[dict(scene, notes="原文依据")])
    b = maps.Work(deployment=scene)
    maps.propose_battle(db, "u", dict(spec={}), m, r, b)
    with pytest.raises(HTTPException):
        maps.apply_battle(db, "u", dict(spec={}), r, book, b)
    assert not book["scenePlans"]
    b.share_grid = True
    maps.apply_battle(db, "u", dict(spec={}), r, book, b)
    assert book["scenePlans"][0]["units"][1]["entry"] == "enemy"
    assert len(r["projection"]["units"]) == 1


def test_alignment_and_failure_trace():
    fit = maps.align([((0, 0), (10, 20)), ((1, 0), (10, 22)), ((0, 1), (8, 20))])
    assert fit["consistent"] and fit["max_error"] < 0.0001
    with pytest.raises(HTTPException):
        maps.align([((0, 0), (1, 1))] * 3)
    plan = hospital()
    plan.links[1].kind = "wall"
    failed = maps.simulate(
        plan, [maps.Step(action="unlock", target="N"), maps.Step(action="move", target="file")], []
    )
    assert all(x["reason"] for x in failed["trace"])
    assert len(failed["player"]["rooms"]) == 1
    win = maps.simulate(
        plan,
        [maps.Step(action=x, target="N") for x in ("unlock", "open")]
        + [maps.Step(action="move", target="file")],
        ["铜钥匙"],
    )
    assert not any(x["reason"] for x in win["trace"])
    assert plan.links[0].locked
