from uuid import uuid4
import json

from backend import config
from backend.auth import CurrentUser
from backend.mcp_server.tools import ToolContext, call_tool, list_tools
from backend.models import Campaign
from backend.tests.test_desk_mcp import desk as desk, game as game, client as client
from backend.tests.test_table_data import save


def test_desktop_tables(desk):
    from backend.services import host_mcp
    client, pair, call = desk
    host_mcp.pairs[pair].user.session_id = "local"
    with config.SessionLocal() as db:
        db.connection().exec_driver_sql("INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
                                        "VALUES ('local','one','test','2099-01-01 00:00:00')")
        db.add(Campaign(id="home", owner_id="one", name="迷雾"))
        db.add(Campaign(id="away", owner_id="other", name="他人"))
        db.commit()
    assert "random_tables" in call("table", action="schema")

    def run(op, request=None, **args):
        return call("table", action="random_tables", request=request,
                    arguments=dict(operation=op, **args))

    catalog = run("list", category="遭遇")
    assert catalog["total"] == 1, catalog
    example = catalog["rows"][0]["id"]
    source = run("read", table_id=example)
    assert source["text"].startswith("在林中")
    assert run("validate", table_id=example) == dict(formula="D100", rows=5)
    assert "error" in run("validate", text="|d6|结果|\n|1|晴|")
    assert "rolls" in run("preview", table_id=example)
    assert run("history", campaign_id="home") == {"history":[]}
    assert "error" in run("save", table_id=example)
    saved = run("save", "create", table_id=example, name="露营")
    assert saved == run("save", "create", table_id=example, name="露营")
    key = saved["id"]
    assert run("list", search="露营")["rows"][0]["id"] == key
    assert run("save", "edit", table_id=key, version=1, category="环境")["version"] == 2
    assert "error" in run("delete", "stale", table_id=key, version=1)
    assert "error" in run("draw", "foreign", table_id=key, campaign_id="away")
    drawn = run("draw", "event-1", table_id=key, campaign_id="home")
    assert "rolls" in drawn, drawn
    assert run("draw", "event-1", table_id=key, campaign_id="home") == drawn
    assert "error" in run("draw", "event-1", table_id=example, campaign_id="home")
    assert run("history", campaign_id="home")["history"] == [drawn]

    entries = [dict(id="s", kind="场景", name="营地", text="夜晚", links=[dict(to="r",label="提及")]),
               dict(id="r", kind="随机表",name="本地",text="旧表",secret=True)]
    assert save(client, 2, "modules", "forest", dict(title="森林",entries=entries)).is_success
    assert "error" in run("copy_to_module","wrong",module="forest",table_id=key,entry_id="s",revision=3)
    receipt = run("copy_to_module","copy",module="forest",table_id=key,entry_id="r",revision=3)
    assert receipt["revision"] == 4, receipt
    assert run("list",module="forest",scene_id="s")["rows"][0]["name"]=="本地"
    assert run("delete", "remove", table_id=key, version=2)["removed"]
    assert run("read",module="forest",entry_id="r")["text"] == source["text"]
    assert run("history",campaign_id="home")["history"] == [drawn]


def test_key_permissions(desk):
    with config.SessionLocal() as db:
        actor = CurrentUser("one","desk","admin")
        ctx = ToolContext(actor, {"table":"read"}, db)
        def tools():
            return {t["name"] for t in list_tools(ctx)}
        assert "read_random_tables" in tools() and "write_random_tables" not in tools()
        assert call_tool("write_random_tables",{},ctx)["isError"]
        assert call_tool("read_random_tables",{"operation":"delete"},ctx)["isError"]
        ctx.permissions["table"]="write"
        assert "write_random_tables" in tools()
        body = dict(operation="save", request=str(uuid4()), name="天气",text="|D6|结果|\n|1-6|晴|")
        result = call_tool("write_random_tables",body,ctx)
        assert not result["isError"],result
        key = json.loads(result["content"][0]["text"])["id"]
        assert not call_tool("read_random_tables",dict(operation="preview",table_id=key),ctx)["isError"]
        ctx.permissions.clear()
        assert "read_random_tables" not in tools()
