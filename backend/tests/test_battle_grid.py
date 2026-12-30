from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from backend.services import host_deployment as live, battle_actions
from backend.services.keeper import Encounter
from backend.services.battle_grid import Field


def table():
    grid = dict(
        source="map:m",
        w=10,
        h=10,
        ox=0,
        oy=0,
        unit="英尺",
        scale=5,
        mode="strict",
        walls=[],
        blocked=[44],
        rough=[46],
        cover=[35],
    )
    plan = dict(
        id="p",
        ready=True,
        kind="battle",
        trigger="遭遇",
        media=["map:m"],
        grid=grid,
        units=[
            dict(side="玩家", x=25, y=45, range=30),
            dict(side="敌方", x=65, y=45),
            dict(side="敌方", x=95, y=95, hidden=True),
        ],
    )
    combat = dict(id=2, current="pc", round=1, order=["pc", "monster"])
    state = dict(combat=combat, npcs=dict(monster=dict(hp=4)))
    seat = SimpleNamespace(
        scene="A",
        module_data=dict(scenePlans=[plan]),
        reply={},
        team=None,
        system="dnd",
        encounter=Encounter(state, {"速度": 30}, None),
        media=dict(image1=dict(kind="map", id="m")),
    )
    assert live.attach(seat, "p")["queued"]
    live.act(seat, "bind_piece", dict(slot=2, actor="monster"))
    return seat


def test_route_and_intent():
    s = table()
    v = live.project(s)
    assert v["remaining"] == 30 and v["canAct"]
    t = dict(
        hostKind="action",
        pieceAction=dict(revision=v["revision"], branch="a", kind="move", x=55, y=45),
    )
    data = {}
    battle_actions.submit(s, {"id": "a"}, t, data)
    assert data["pieceAction"]["updated"]
    v = live.project(s)
    assert v["remaining"] == 10 and len(v["paths"][1]) == 4
    with pytest.raises(HTTPException):
        battle_actions.submit(s, {"id": "a"}, t, {})
    s.piece_intent = None
    assert "error" in live.act(s, "move_piece", dict(slot=1, x=95, y=95))
    assert live.act(s, "move_piece", dict(slot=1, x=45, y=25))["reaction"] == [2]
    assert live.act(s, "resume_move", dict(slot=1))["updated"]
    assert live.project(s)["remaining"] == 0
    s.encounter.state["combat"].update(round=2, conditions={"pc": {"减速": 1}})
    assert live.project(s)["remaining"] == 15


def test_identity_and_return():
    s = table()
    live.act(s, "piece_visibility", dict(slot=1, hidden=True))
    assert [u["number"] for u in live.project(s)["units"]] == [2]
    live.act(s, "piece_visibility", dict(slot=1, hidden=False))
    live.act(s, "move_piece", dict(slot=1, x=15, y=15))
    s.reply = dict(scene="B")
    assert live.project(s) is None
    s.reply = {}
    live.attach(s, "p")
    assert live.project(s)["units"][0]["x"] == 15
    assert "monster" not in str(live.project(s))
    s.encounter.state["combat"]["current"] = "monster"
    assert not live.project(s)["canAct"]


def test_obstacles_and_targeting():
    s = table()
    b = live.active(s)
    a, t, _ = b["slots"]
    assert "error" in battle_actions.weapon(s, "pc", "monster", {})
    g = b["grid"]
    g["blocked"] = []
    assert battle_actions.weapon(s, "pc", "monster", {}) is None
    assert battle_actions.aim(b, a, t, "melee")["error"]
    assert Field(g).area(a, t, "cone", 30, b["slots"]) == [2]
    assert Field(g).area(a, t, "circle", 5, b["slots"]) == [2]
    assert Field(g).area(a, t, "line", 30, b["slots"]) == [2]
    g["walls"] = [[4, 0, 4, 10]]
    assert not Field(g).route(a, t, set())
    assert not Field(g).aim(a, t)["sight"]
    assert Field(g).route(a, dict(x=35, y=55), set())["cost"] == 5
    g["rough"] = [53]
    assert Field(g).route(a, dict(x=35, y=55), set())["cost"] == 10


def test_assistance_waits_for_ruling_and_cover_applies_once():
    from backend.services.host_combat import Battle
    from backend.tests.test_host_resolution import attack

    s = table()
    b = live.active(s)
    b["grid"]["mode"] = "assist"
    result = live.act(s, "move_piece", dict(slot=1, x=95, y=95))
    assert "notice" in result and b["slots"][0]["x"] == 25
    assert live.act(s, "resume_move", dict(slot=1))["updated"]
    assert b["slots"][0]["x"] == 95
    s = table()
    b = live.active(s)
    b["grid"].update(blocked=[], cover=[46])
    s.encounter.stats.update({"HP": 12, "力量": 16, "熟练加值": 2})
    s.encounter.state["combat"]["hit"] = []
    s.encounter.seat = s
    fight = Battle(s.encounter, s.reply, None, "dnd", {"HP": 12})
    result = fight.declare(**attack(enemy="monster"))
    assert result["waiting"]["target"] == 17
    assert s.encounter.state["exchange"]["shot"] == [1, 2]


def test_free_movement_and_stale_branch():
    s = table()
    b = live.active(s)
    b.pop("grid")
    action = dict(branch="x", revision=live.project(s)["revision"], kind="move", x=23, y=29)
    with pytest.raises(HTTPException):
        battle_actions.submit(s, {"id": "y"}, dict(hostKind="action", pieceAction=action), {})
    assert live.act(s, "move_piece", dict(slot=1, x=23, y=29))["updated"]
    assert b["slots"][0]["x"] == 23
