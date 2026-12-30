from uuid import uuid4

from backend.routers import table_world, table_host
from backend.tests.test_desk_mcp import client as client, desk as desk, game as game, save


def test_table_registry_world_and_map(desk, monkeypatch):
    from backend import config
    from backend.services import host_mcp

    client, pair, call = desk
    assert "error" in call("table")
    with config.SessionLocal() as db:
        db.connection().exec_driver_sql("INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
                                        "VALUES ('local','one','test','2099-01-01 00:00:00')")
        db.commit()
    host_mcp.pairs[pair].user.session_id = "local"
    schemas = call("table")
    for name in (*table_world.READS, *table_world.WRITES):
        assert schemas[name]["properties"] == table_host.WORLD_TOOLS[name]["inputSchema"]["properties"]
    assert "oracle" not in schemas
    read = dict(branch="s", revision=2)
    state = call("table", action="world", arguments=read)
    assert not state["manual"] and not state["rows"]
    change = dict(action="record_world", generation=state["generation"],
                  args=dict(kind="地点", subject="钟楼", slot="封锁", view="事实", value="解除",
                            basis="警署公告", public=True, sender="", correction=""))
    assert "error" in call("table", action="world", arguments=dict(read, **change), request="blocked")
    session = client.get("/table/library").json()["sessions"][0]
    session["hostManual"] = True
    assert save(client, 2, "sessions", "s", session).is_success
    write = dict(action="world", arguments=dict(read, revision=3, **change))
    assert "error" in call("table", **write)
    result = call("table", request="change", **write)
    assert result["revision"] == 4 and result["rows"][0]["value"] == "解除"
    assert call("table", request="change", **write) == result
    assert "error" in call("table", request="stale", **write)
    calendar = dict(read, revision=4, action="set_calendar", args={"date": "1928-01-20 14:00"},
                    generation=state["generation"])
    assert "error" in call("table", action="world", request="change", arguments=calendar)
    assert call("table", action="world", request="clock", arguments=calendar)["revision"] == 5
    assert "error" in call("table", action="world", arguments=dict(calendar, action="oracle"))
    assert "error" in call("table", action="world", arguments=dict(read, extra="unknown"))
    receipt = dict(actor="one", generation=state["generation"], request_id=str(uuid4()),
                   revision=5, kind="sessions", id="s", value=session)
    assert call("table", action="verify", arguments=receipt)["status"] == "absent"
    blank = call("table", action="exploration", request="new", arguments=dict(module="m", action="blank"))
    plan = call("table", action="exploration", arguments=dict(module="m", action="load", version=blank["version"]))
    assert plan["plan"] == blank["plan"]
    assert "error" in call("table", action="prop_art", arguments=dict(module="m", branch="s"))
    assert "items" in call("table", action="prop_art", arguments=dict(module="m"))

    from backend.routers import table_maps, prep_worker
    monkeypatch.setattr(prep_worker, "provider", lambda: ({"service": "test"}, {"apiKey": "private"}))
    assert call("preparation", action="provider") == {"service": "test"}
    monkeypatch.setattr(prep_worker, "provider", lambda feature: ({"service": feature}, {"apiKey": "private"}))
    assert call("preparation", action="visual_provider") == {"service": "vision"}
    generated = []

    async def paint(body, response, user):
        generated.append(body.prompt)
        return {"tile": "test"}

    monkeypatch.setattr(table_maps, "paint", paint)
    request = dict(action="paint", request="paint", arguments=dict(prompt="石砖", approved=True))
    assert "error" in call("table", action="paint", request="invalid", arguments=dict(prompt="石砖"))
    assert call("table", **request) == call("table", **request) == {"tile": "test"}
    assert generated == ["石砖"]
    assert "error" in call("table", action="material", arguments=dict(branch="absent", art="0"*32))
    assert len(generated) == 1


def test_table_routes_have_mcp_coverage():
    """Every new table route needs an integration path or an explicit transport boundary."""
    from backend.main import app
    from backend.route_table import endpoint_routes
    from backend.services import desk_manage, desk_protocol
    from typing import get_args

    registry = {item["operation"] for item, _ in desk_manage.catalog()}
    special = {
        "world": "world", "library/verify": "verify", "prop-art": "prop_art",
        "exploration": "exploration", "exploration/paint": "paint", "exploration/material": "material",
        "roll-tables": "random_tables", "roll-tables/draw": "random_tables", "roll-tables/save": "random_tables",
    }
    assert desk_protocol.COMMANDS["arkham_table"][0] is desk_protocol.Table
    assert set(special.values()) <= set(get_args(desk_protocol.Table.model_fields["action"].annotation))
    prep = {
        "prep-tasks": "list", "prep-tasks/overview": "list", "prep-tasks/provider": "provider",
        "prep-tasks/{task_id}": "inspect", "prep-tasks/{task_id}/launch": "launch",
        "prep-tasks/images/book": "visual_preflight",
        "prep-tasks/images/provider": "visual_provider",
        "prep-tasks/images/{key}/{action}": "visual_status",
        "prep-tasks/{key}/maps/{action}": "map_list",
        "prep-tasks/edits/proposals/list": "proposals",
        "prep-tasks/{task_id}/delivery/{operation}": "report",
        "prep-tasks/{task_id}/update": "update", "prep-tasks/{task_id}/{action}": "resume",
    }
    assert set(prep.values()) <= set(get_args(desk_protocol.Preparation.model_fields["action"].annotation))
    from backend.services import prep_maps
    actions = set(get_args(desk_protocol.Preparation.model_fields["action"].annotation))
    assert {*prep_maps.ACTIONS, "visual_patch", "visual_sources", "publish"} <= actions
    assert actions.isdisjoint({"authorize", "apply", "reject", "undo", "share", "confirm"})
    # Client transports, pairing, consent, and player input stay on their existing channels.
    transport = {"prep-tasks/images/upload", "prep-tasks/images/confirm",
                 "prep-tasks/edits/proposals/authorize", "prep-tasks/edits/{key}/{decision}",
                 "prep/mcp", "host", "host/binding", "host/connections", "host/desk", "host/desk/pending", "host/events",
                 "host/mcp", "host/mobile/binding", "host/mobile/turn", "host/pair", "host/revoke"}
    missing = {r.path.removeprefix("/api/table/") for r in endpoint_routes(app.routes)
               if r.path.startswith("/api/table/") and any(f"{m} {r.path}" not in registry for m in r.methods)}
    uncovered = missing - special.keys() - prep.keys() - transport
    assert not uncovered


def test_host_systems_share_world_contract():
    for tools in (table_host.TOOLS, table_host.DND_TOOLS):
        assert {*table_world.WRITES, *table_world.READS, "oracle", "draw_table"} <= tools.keys()
        for name, spec in table_host.WORLD_TOOLS.items():
            assert tools[name] == spec
