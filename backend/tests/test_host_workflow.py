"""A client follows the advertised MCP steps. No provider, real credentials or UI required."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from uuid import uuid4
from types import SimpleNamespace

import pytest

from backend import config
from backend.auth import get_current_user
from backend.routers import table_host
from backend.services import host_flow, host_mcp, keeper_store, prep_book
from backend.services.host_world import World
from backend.tests.test_desk_mcp import card, client as client, desk as desk, game as game
from backend.tests.test_prep_world import TEXT, START, LIE, fire, brigade, item, fact
from backend.tests.test_table_data import save


@pytest.mark.parametrize("text,phase,expected", [
    ("我询问医生案情", "dialogue", "npc_view"),
    ("我翻看背包", "inventory", "find_props"),
    ("我搜索柜子", "investigate", "read_module"),
    ("我休息三天", "time", "advance_time"),
    ("我攻击守卫", "combat", "begin_combat"),
    ("我检查地图", "investigate", "explore_map"),
])
def test_recommendation_does_not_expand_authorization(text, phase, expected):
    world = World({}, {}, {"clues": []}, 1, text)
    for tools in (table_host.TOOLS, table_host.DND_TOOLS):
        seat = SimpleNamespace(query=False, reply={}, world=world, tools=tools,
                               encounter=SimpleNamespace(state={}))
        flow = host_flow.guidance(seat, dict(kind="action", input=text, scene="旅馆"))
        assert flow["phase"] == phase and expected in flow["recommended"]
        assert set(flow["recommended"]) <= tools.keys()
        assert len(flow["recommended"]) <= 10
        if phase == "combat":
            assert ("weapon_attack" in flow["recommended"]) == (tools is table_host.DND_TOOLS)
        seat.query = True
        assert not host_flow.guidance(seat, dict(input=text))["recommended"]


def test_saved_receipt_is_scoped_to_the_original_checkpoint(tmp_path):
    def connect(_):
        return sqlite3.connect(tmp_path / "keeper.sqlite")

    turn = str(uuid4())
    state = json.dumps(dict(_mcpReceipt=json.dumps(["gen", "original", turn])))
    with closing(connect(False)) as db:
        keeper_store.schema(db)
        db.execute("CREATE TABLE library(owner TEXT, kind TEXT, id TEXT, body TEXT)")
        db.execute("INSERT INTO keeper_history VALUES ('owner','original','module',0,'anchor',?)", (state,))
        fork = dict(id="fork", moduleId="module", parentId="original",
                    turns=[dict(_origin=dict(id="anchor"))])
        keeper_store.saved(db, "owner", fork, "gen")
        assert db.execute("SELECT count(*) FROM keeper_history").fetchone()[0] == 2
        db.commit()

        def lookup(owner="owner", branch="original", module="module", version="gen"):
            return keeper_store.receipt(connect, owner, branch, module, version, turn)

        assert lookup() == "saved"
        for args in (dict(owner="other"), dict(branch="fork"), dict(module="other"), dict(version="new")):
            assert lookup(**args) == "unconfirmed"
        keeper_store.saved(db, "owner", dict(id="original", moduleId="module", turns=[]), "gen")
        db.commit()
        assert lookup() == "unconfirmed"


def test_full_status_reaches_plans_outside_the_context():
    world = World({}, {}, {"clues": []}, 1, "")
    for i in range(30):
        assert "error" not in world.act(
            "plan_event", ref=f"visit{i}", title=f"来访{i}", after=10+i,
            delay=0, repeat="一次", needs=[], cancel=[], effects=[], anyOf=False,
            place="", npc="", interrupt=False, public=False, replace=False,
        )
    assert len(world.status()["plans"]) == 24 and world.status()["planCount"] == 30
    assert len(world.act("world_status", ref="")["plans"]) == 30
    assert world.act("world_status", ref="visit29")["title"] == "来访29"


def prepare(desk, legacy):
    c, pair, call = desk
    user = host_mcp.pairs[pair].user
    with config.SessionLocal() as db:
        db.connection().exec_driver_sql(
            "INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
            "VALUES ('local','one','test','2099-01-01 00:00:00')"
        )
        db.commit()
    user.session_id = "local"
    c.app.dependency_overrides[get_current_user] = lambda: user
    cid = call("create_characters", request="one", cards=[card("安娜")])["cards"][0]["id"]
    updated = call("catalog", character_id=cid)["updated_at"]
    members = [dict(actor=dict(id="pc", name="安娜", link=dict(id=cid), stats={"聆听": 50, "HP": 10},
                               items=[]), updated=updated)]
    assert save(c, 2, "modules", "source", dict(title="旅馆", system="coc", source=TEXT)).is_success
    task = call("preparation", action="create", arguments=dict(
        module="source", document="@source", service="test", revision=3, minutes=15, max_requests=2,
        request_id=str(uuid4()),
    ))

    def follow(result, **extra):
        next_step = result["workflow"]["next"]
        assert next_step["tool"] == "arkham_preparation", result
        args = next_step["arguments"]
        return call("preparation", **dict(args, arguments={**args["arguments"], **extra}))

    if task["workflow"]["phase"] == "connect":
        task = follow(task)
    chunk = follow(task, request_id=str(uuid4()))
    assert chunk["source"] == TEXT and "schema" in chunk
    incident = fire()
    if legacy:
        incident.plan = None
    chapter = prep_book.Chapter(
        rules="CoC 7", start_date="1928-02-28 00:00", start_quote=START,
        notes=[item("场景", "旅馆", "旅馆"), incident, brigade(),
               item("人物", "医生", LIE, facts=[fact("首领", "镇长", kind="人物", subject="医生",
                                                   view="判断", quote=LIE)]),
               item("结局", "离开", "离开")],
    )
    book = follow(chunk, draft=chapter.model_dump_json())
    assert book["workflow"]["phase"] == "ready_for_trial", book
    trial = follow(book, members=members)
    assert trial["workflow"]["mustStop"] and not trial["blockers"]
    assert trial["world"]["plans"] == (1 if legacy else 2)
    launch = follow(trial, members=members)
    auth = launch["workflow"]
    assert auth["mustStop"] and auth["next"]["tool"] == "arkham_resume_game"
    assert "user_host_authorization" in auth["next"]["requires"]
    assert "镇长" not in str(launch)
    # The fixture explicitly grants host consent here, after confirming the trial.
    resume = dict(auth["next"]["arguments"], request="bind")
    connected = call("resume_game", **resume)
    assert connected.get("prepared") and connected["branch"] == launch["branch"], connected
    assert call("resume_game", **resume) == connected
    return launch["branch"]


@pytest.mark.parametrize("case", ["fire", "prevented", "legacy"])
def test_desktop_to_calendar(desk, case):
    c, pair, call = desk
    branch = prepare(desk, case == "legacy")
    doc = c.get("/table/library").json()
    session, = [s for s in doc["sessions"] if s["id"] == branch]
    shell, = [m for m in doc["modules"] if m["id"] == session["moduleId"]]
    assert not session["turns"] and "镇长" not in str((session, shell))
    revision = doc["revision"]
    token = str(uuid4())

    def command(action, **args):
        return c.post("/table/host", json=dict(action=action, branch=branch, token=token,
                                               revision=revision, **args))

    def persist():
        nonlocal revision
        assert save(c, revision, "sessions", branch, session).is_success
        revision += 1

    assert command("start", mcp_pair=pair).is_success
    pool = ThreadPoolExecutor(1)
    try:
        for index in range(1 if case == "prevented" else 2):
            event = session["hostPending"] = str(uuid4())
            session["turns"].append(dict(role="user", hostKind="action", hostEvent=event,
                                         text="继续等待一小时" if index else "我在旅馆休息三天"))
            persist()
            pending = pool.submit(command, "turn", event=event)
            job = call("wait", seconds=5)
            assert "context" in job, job
            turn = job["turn"]
            assert call("wait", receipt=turn)["status"] == "open"
            ctx = job["context"]
            assert ctx["workflow"]["phase"] == "time"
            if index:
                assert not ctx["world"]["stopped"] and not ctx["workflow"]["mustStop"]
                assert ctx["world"]["previousStop"]["at"] == 120
            offered = {t["name"] for t in job["tools"]}
            assert "advance_time" in offered and len(offered) < len(job["available"])
            full = call("wait", turn=turn, catalog="full")
            assert len(json.dumps(job, ensure_ascii=False)) < len(json.dumps(full, ensure_ascii=False))
            assert len(call("wait", turn=turn, tool="npc_view")["tools"]) == 1
            assert "error" in call("wait", turn=str(uuid4()), tool="npc_view")

            def act(name, **arguments):
                return call("action", turn=turn, request=name, name=name, arguments=arguments)

            if not index:
                assert act("npc_view", subject="医生")["perspective"][0]["value"] == "镇长"
                assert not act("npc_view", subject="医生")["workflow"]["mustStop"]
                if case == "prevented":
                    assert "error" not in act("record_world", **fact("排险", "已完成"), basis="玩家已排险",
                                              public=True, sender="", correction="")
            args = dict(minutes=60 if index else 4320, start="")
            result = act("advance_time", **args)
            assert result == act("advance_time", **args)
            if case == "prevented":
                assert result["minute"] == 4320 and not result["workflow"]["mustStop"]
                assert [r["status"] for r in result["timeline"]] == ["cancelled"]
            else:
                assert result["minute"] == (130 if index else 120), result
                assert result["stopped"] and result["workflow"]["mustStop"]
                assert act("inventory", action="add", item="不应得到")["mustStop"]
                if case == "legacy" and not index:
                    review = act("prep_review", offset=0)["items"][0]
                    assert review["due"]
                    assert "error" not in act("resolve_prep_review", ref=review["ref"], action="resolve",
                                              reason="已核实失火")
                elif index:
                    assert result["stopped"] == "消防队到场"
            answer = dict(turn=turn, narration="外面响起脚步声。", dialogue=[], memo="")
            assert call("finish", **answer)["receipt"] == turn
            response = pending.result(5)
            assert response.is_success, response.text
            assert call("finish", **answer)["status"] == "staged"
            assert "error" in call("finish", **dict(answer, memo="改变原稿"))
            reply = response.json()
            assert "镇长" not in response.text and "不应得到" not in response.text
            session.pop("hostPending")
            session["state"]["time"] = reply["time"]
            session["turns"].append(dict(role="assistant", text=reply["text"]))
            persist()
            assert call("wait", receipt=turn)["status"] == "saved"
            assert call("wait", receipt=str(uuid4()))["status"] == "unconfirmed"
    finally:
        command("stop")
        pool.shutdown()
