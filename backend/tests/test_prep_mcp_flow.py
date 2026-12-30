"""Drive both MCP phases through the signed-in desktop bridge, with a disposable library."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest

from backend import config
from backend.auth import CurrentUser, get_current_user
from backend.routers import table_prep
from backend.models import Character
from backend.services import desk_protocol, keeper_store
from backend.tests.test_desk_mcp import card, client as client, desk as desk, game as game
from backend.tests.test_prep_pipeline import ACTOR, TEXT, chapter
from backend.tests.test_table_data import save


@pytest.fixture
def local(desk, monkeypatch):
    c = desk[0]
    c.app.include_router(table_prep.router)
    c.app.include_router(table_prep.mcp_router)
    monkeypatch.setattr(table_prep, "grants", {})
    with config.SessionLocal() as db:
        db.connection().exec_driver_sql(
            "INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
            "VALUES ('local','one','test','2099-01-01 00:00:00')"
        )
        db.commit()
    user = CurrentUser("one", "one", "admin", session_id="local")
    monkeypatch.setitem(c.app.dependency_overrides, get_current_user, lambda: user)
    assert save(c, 2, "modules", "src", dict(
        title="雾港", system="coc", entries=[], documents=[dict(id="d", text=TEXT)]
    )).is_success

    def connect(*, prep_images=False):
        key = uuid4()
        auth = "Bearer " + str(uuid4())
        desk_protocol.ticket(key).write_text(hashlib.sha256(auth.encode()).hexdigest())
        pair = c.post("/table/host/desk", json=dict(ticket=str(key),prep_images=prep_images)).json()["pair"]

        def call(tool="arkham_preparation", /, **arguments):
            response = c.post(
                "/api/table/host/mcp",
                headers={"Authorization": auth, "Accept": "application/json, text/event-stream"},
                json=dict(jsonrpc="2.0", id=1, method="tools/call",
                          params=dict(name=tool, arguments=arguments)),
            )
            assert response.is_success, response.text
            return json.loads(response.json()["result"]["content"][0]["text"])

        return pair, call

    spec = dict(module="src", document="d", revision=3, service="client", minutes=10,
                max_requests=5, request_id=str(uuid4()))
    return c, user, connect, spec


def follow(call, result, **extra):
    step = result["workflow"]["next"]
    args = dict(step["arguments"])
    if step["tool"] == "arkham_preparation":
        args["arguments"] = {**args.get("arguments", {}), **extra}
    else:
        args.update(extra)
    return call(step["tool"], **args)


def action_before_disconnect(call, turn):
    def retry(name, /, **args):
        packet = dict(turn=turn, request=str(uuid4()), name=name, arguments=args)
        result = call("arkham_action", **packet)
        assert "error" not in result, result
        assert call("arkham_action", **packet) == result
        return result

    retry("remember_npc", ref="east", name="巡夜人", hp=8, dex=50, note="暗号：松针")
    assert retry("secret_check", ref="east", skill="聆听", target=50, difficulty=2)["passed"]
    assert retry("inventory", action="add", item="铜铃")["count"] == 1
    retry("give_clue", name="脚印", text="脚印通向门外。")
    assert retry("request_check", skill="聆听", difficulty=1)["workflow"]["mustStop"]


def test_desktop_default_to_original_branch(local, monkeypatch):
    c, _, connect, spec = local
    pair, call = connect()
    task = call(action="create", arguments=spec)
    assert task["spec"]["structured"] and task["workflow"]["phase"] == "connect", task
    assert call(action="create", arguments=spec)["id"] == task["id"]
    status = follow(call, task)
    for i in range(2):
        assert status["workflow"]["phase"] == "extract", status
        part = follow(call, status, request_id=str(uuid4()))
        assert "schema" in part and not part["workflow"]["mustStop"]
        if not i:
            failure = follow(call, part, draft="{}")
            assert "原编号" in failure["error"]
            assert failure["workflow"]["phase"] == "repair"
            assert failure["workflow"]["next"]["arguments"] == part["workflow"]["next"]["arguments"]
            pending = call(action="status", task_id=task["id"])
            assert pending["workflow"]["phase"] == "verify_receipt"
            outstanding = follow(call, pending)
            assert outstanding["workflow"]["mustStop"] and outstanding["outcome"] == "pending"
        draft = chapter(part["source"]).model_dump_json()
        status = follow(call, part, draft=draft)
        assert follow(call, part, draft=draft) == status
    assert status["workflow"]["phase"] == "ready_for_trial" and status["used"] == 2
    created = call("arkham_create_characters", cards=[card("安娜")], request="new")
    cid = created["cards"][0]["id"]
    with config.SessionLocal() as db:
        other_id = db.query(Character.id).filter_by(user_id="other").scalar()
    assert "error" in call("arkham_catalog", character_id=other_id)
    detail = call("arkham_catalog", character_id=cid)
    assert detail["data"]["strength"] == 14 and "strength" in detail["fields"]
    members = [dict(actor=dict(ACTOR, link={"id": detail["id"]}), updated=detail["updated_at"])]
    preview = follow(call, status, members=members)
    assert preview["workflow"]["mustStop"] and not preview["blockers"], preview
    launched = follow(call, preview, members=members)
    assert launched["workflow"]["phase"] == "awaiting_host_authorization"
    assert launched["workflow"]["mustStop"]
    assert follow(call, preview, members=members) == launched
    before_auth = call("arkham_status")
    assert before_auth["status"] == "ready" and before_auth["workflow"] == launched["workflow"]
    branch = launched["branch"]
    assert "error" in call("arkham_resume_game", request="r1", branch=branch)
    assert "error" in follow(call, launched, request="r1", branch="s")
    assert "error" in follow(call, launched, request="r1", prepared_task=str(uuid4()))
    bound = follow(call, launched, request="r1")
    assert bound["count"] == 0 and bound["prepared"] and bound["revision"] == 4, bound
    assert follow(call, bound)["workflow"]["phase"] == "connecting"
    assert follow(call, launched, request="r1") == bound
    assert "error" in follow(call, launched, request="r2")
    plan = c.post("/table/host/desk", json=dict(pair=pair)).json()
    assert plan["branch"] == branch and plan["resume"] and plan["revision"] == 4
    assert "幕后秘密" not in str(plan)
    data = c.get("/table/library").json()
    assert data["revision"] == 4 and "幕后秘密" not in str(data)
    game = next(g for g in data["sessions"] if g["id"] == branch)
    token = str(uuid4())

    def host(action, revision, **args):
        return c.post("/table/host", json=dict(action=action, revision=revision, branch=branch,
                                               token=token, **args))

    assert host("start", 4, mcp_pair=pair).is_success
    assert follow(call, bound)["workflow"]["next"]["tool"] == "arkham_wait"
    other_pair, other = connect()
    assert "已有主持连接" in follow(other, launched, request="r3")["error"]
    event = game["hostPending"] = str(uuid4())
    game["turns"].append(dict(role="user", hostKind="action", text="请开始冒险", hostEvent=event))
    assert save(c, 4, "sessions", branch, game).is_success
    draws = []

    def draw(sides):
        draws.append(sides)
        return 22

    monkeypatch.setattr(keeper_store, "secrets", SimpleNamespace(randbelow=draw))
    with ThreadPoolExecutor(1) as pool:
        try:
            pending = pool.submit(host, "turn", 5, event=event)
            turn = call("arkham_wait", seconds=4)
            assert "幕后秘密" in str(turn["context"])
            action_before_disconnect(call, turn["turn"])
            call("arkham_finish", turn=turn["turn"], narration="门口起雾了。", dialogue=[], memo="")
            response = pending.result(5)
            assert response.is_success, response.text
        finally:
            host("stop", 5)
    assert "待回应" in follow(other, launched, request="r3")["error"]
    recovered = follow(other, launched, request="recover", recover_pending=True)
    assert recovered["pending"] == event
    assert host("start", 5, mcp_pair=other_pair).is_success
    try:
        assert other("arkham_wait", receipt=turn["turn"])["status"] == "staged"
        replay = host("replay", 5, event=event)
        assert replay.is_success and replay.json() == response.json()
        assert host("replay", 5, event=event).json() == replay.json()
        assert draws == [100] and "松针" not in replay.text
        assert replay.json()["inventory"] == [dict(action="add", item="铜铃")]
        assert replay.json()["clues"] == [dict(name="脚印", text="脚印通向门外。")]
        assert replay.json()["check"]["target"] == 50
        assert other("arkham_wait", seconds=0) == {"status": "waiting"}
    finally:
        host("stop", 5)
    game.pop("hostPending")
    game["hostCheck"] = replay.json()["check"]
    game["state"]["actors"][0]["items"].append("铜铃")
    game["state"]["known"].append(dict(replay.json()["clues"][0], id=event + "-0", kind="线索"))
    game["turns"].append(dict(role="assistant", text=response.json()["text"]))
    assert save(c, 5, "sessions", branch, game).is_success
    restored_pair, reconnected = connect()
    restored = follow(reconnected, launched, request="r3")
    assert restored["count"] == 2 and restored["branch"] == branch
    sessions = c.get("/table/library").json()["sessions"]
    assert len(sessions) == 2
    state = next(s for s in sessions if s["id"] == branch)["state"]
    assert state["actors"][0]["items"] == ["铜铃"] and len(state["known"]) == 1
    assert host("start", 6, mcp_pair=restored_pair).is_success
    try:
        assert reconnected("arkham_wait", receipt=turn["turn"])["status"] == "saved"
        assert "error" in reconnected("arkham_action", turn=turn["turn"], request="stale",
                                      name="inventory", arguments=dict(action="add", item="铜铃"))
    finally:
        host("stop", 6)


def test_legacy_draft_replay_and_explicit_mode(local):
    c, _, connect, spec = local
    _, call = connect()
    legacy = c.post("/table/prep-tasks", json=spec).json()
    replay = call(action="create", arguments=spec)
    assert replay["id"] == legacy["id"] and not replay["spec"]["structured"]
    assert "error" in call(action="create", arguments=dict(spec, structured=True))
    draft = call(action="create", arguments=dict(spec, request_id=str(uuid4()), structured=False))
    assert not draft["spec"]["structured"]
    status = follow(call, draft)
    part = follow(call, status, request_id=str(uuid4()))
    done = follow(call, part, draft="仅整理原文")
    assert done["state"] == "completed" and done["workflow"]["phase"] == "draft_complete"
    assert done["workflow"]["mustStop"] and "version" not in done
    assert "仅收集草稿" in call(
        action="launch", task_id=draft["id"],
        arguments=dict(version="", members=[dict(actor=ACTOR, updated=None)]),
    )["error"]
    assert "仅整理原文" not in str(call(action="list"))


def test_paired_preparation_guides_only_authorized_operations(local):
    from backend.tests.test_prep_tasks import call

    c, _, connect, spec = local
    task = c.post("/table/prep-tasks", json=dict(spec, structured=True)).json()
    url = "/table/prep-tasks/" + task["id"]
    pair = c.post(url + "/pair", json={"service": "client"}).json()
    headers = {"Authorization": "Bearer " + pair["token"], "Accept": "application/json, text/event-stream"}
    _, desktop = connect()
    active = desktop(action="inspect", task_id=task["id"])
    assert active["workflow"]["phase"] == "other_executor"
    assert "error" in desktop(action="status", task_id=task["id"])
    status = call(c, headers, "status")
    for _ in range(2):
        next_op = status["workflow"]["next"]
        assert next_op["tool"] == "arkham_prep_continue"
        piece = call(c, headers, "continue", **next_op["arguments"], request_id=str(uuid4()))
        next_op = piece["workflow"]["next"]
        assert next_op["tool"] == "arkham_prep_submit"
        bad = call(c, headers, "submit", **next_op["arguments"], draft="{}")
        assert bad["workflow"]["phase"] == "repair"
        status = call(c, headers, "submit", **next_op["arguments"],
                      draft=chapter(piece["source"]).model_dump_json())
    assert status["workflow"]["phase"] == "ready_for_trial"
    assert status["workflow"]["mustStop"] and status["workflow"]["next"]["tool"] is None


def test_no_handoff_on_blockers_or_missing_permission(local):
    c, _, connect, spec = local
    _, call = connect()
    task = call(action="create", arguments=spec)
    status = follow(call, task)
    for _ in range(2):
        piece = follow(call, status, request_id=str(uuid4()))
        notes = chapter(piece["source"])
        notes.notes = [note for note in notes.notes if note.kind != "结局"]
        status = follow(call, piece, draft=notes.model_dump_json())
    assert status["state"] == "completed" and status["card"]["blockers"]
    assert status["workflow"]["phase"] == "blocked"
    assert status["workflow"]["mustStop"] and status["workflow"]["next"]["tool"] is None
    assert "error" in call("arkham_resume_game", branch="s", prepared_task=task["id"], request="a")
    assert c.get("/table/library").json()["revision"] == 3
