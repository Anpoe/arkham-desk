from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
import json
from uuid import uuid4

import pytest

from backend import config
from backend.models import Character, CharacterSchema, User
from backend.models.db import init_db
from backend.routers import table_data
from backend.services import desk_protocol
from backend.tests.test_characters_api import SCHEMA
from backend.tests.test_table_data import save
from backend.tests.test_table_host import client as client, game as game


@pytest.fixture
def desk(game, tmp_path, monkeypatch):
    client, _, _, _ = game
    engine, factory = init_db(table_data.paths.DB_PATH)
    monkeypatch.setattr(config, "SessionLocal", factory)
    monkeypatch.setattr(desk_protocol, "ticket", lambda key: tmp_path / str(key))
    with factory() as db:
        db.add(User(id="one", role="admin", username="desk"))
        db.add(User(id="other", role="player", username="other"))
        db.commit()
        for ref in ("coc-test", "dnd-test"):
            db.add(CharacterSchema(schema_id=ref, name=ref, document=dict(SCHEMA, id=ref)))
        db.add(Character(user_id="other", name="别人", schema_ref="coc-test", data={}))
        db.commit()
    key = uuid4()
    path = desk_protocol.ticket(key)
    auth = "Bearer " + str(uuid4())
    path.write_text(hashlib.sha256(auth.encode()).hexdigest())
    url = "/table/host/desk"
    assert client.post(url, headers={"remote": "1"}, json=dict(ticket=str(key))).status_code == 403
    pair = client.post(url, json=dict(ticket=str(key))).json()["pair"]
    assert not path.exists()
    assert client.post(url, json=dict(ticket=str(key))).status_code == 409

    def call(tool_name, **args):
        response = client.post("/api/table/host/mcp", headers={
            "Authorization": auth, "Accept": "application/json, text/event-stream"},
            json=dict(jsonrpc="2.0", id=1, method="tools/call",
                      params=dict(name="arkham_" + tool_name, arguments=args)))
        return json.loads(response.json()["result"]["content"][0]["text"])

    yield client, pair, call
    engine.dispose()


def card(name):
    return dict(name=name, schema_ref="coc-test", data={"strength": 14})


def test_party_transaction(desk):
    client, pair, call = desk
    assert call("catalog")["characters"]["total"] == 0
    assert client.post("/table/host/desk", json=dict(pair=pair)).json()["phase"] == "searched"
    assert call("catalog", schema_ref="coc-test", field="strength")["field"]["max"] == 20
    for invalid in (dict(card("B"), data={"typo": 1}), card("A"),
                    dict(card("B"), schema_ref="dnd-test"), "别人"):
        assert "error" in call("start_game", request="1", module="雾港", player=card("A"),
                               companions=[invalid])
        assert call("catalog")["characters"]["total"] == 0
    args = dict(request="2", cards=[card("A"), card("B")])
    result = call("create_characters", **args)
    progress = client.post("/table/host/desk", json=dict(pair=pair)).json()
    assert progress["phase"] == "created" and progress["detail"] == "A、B"
    assert result == call("create_characters", **args)
    assert "error" in call("create_characters", request="2", cards=[card("C")])
    assert call("catalog")["characters"]["total"] == 2
    cid = result["cards"][0]["id"]
    assert "error" in call("start_game", request="3", module="m", player=cid, companions=["A"])
    assert call("start_game", request="4", module="m", player=cid, companions=["B"])["cards"][0]["name"] == "A"


def test_new_party_opening(desk):
    client, pair, call = desk
    args = dict(request="new", module="雾港", player=card("老师"), companions=[card("学生")],
                opening="请从书房开始")
    result = call("start_game", **args)
    assert result == call("start_game", **args)
    assert call("create_characters", request="more", cards=[card("C")])["cards"][0]["name"] == "C"
    plan = client.post("/table/host/desk", json=dict(pair=pair)).json()
    assert plan["opening"] == args["opening"]
    branch = plan["branch"]
    actors = [dict(id=str(uuid4()), name=c["name"], link={"id": c["id"]},
                   stats={"聆听": 50, "MP": 8}, items=[]) for c in plan["cards"]]
    session = dict(moduleId="m", mode="solo", title="雾港", codexHost=True, turns=[],
                   state=dict(scene="序章", time="", goals=[], known=[], actors=actors))
    assert save(client, 2, "sessions", branch, session).is_success
    token = str(uuid4())

    def host(action, revision, **kw):
        return client.post("/table/host", json=dict(action=action, revision=revision,
                           branch=branch, token=token, **kw))

    assert host("start", 3, mcp_pair=pair, allow_audio=True).status_code == 409
    assert host("start", 3, mcp_pair=pair).is_success
    event = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="user", text=args["opening"], hostKind="action", hostEvent=event))
    assert save(client, 3, "sessions", branch, session).is_success
    with ThreadPoolExecutor(1) as pool:
        try:
            pending = pool.submit(host, "turn", 4, event=event)
            job = call("wait", seconds=5)
            assert job["context"]["premise"] == args["opening"]
            assert job["context"]["companions"][0]["name"] == "学生"
            assert call("finish", turn=job["turn"], narration="窗外下雨了。", dialogue=[], memo="")["status"] == "submitted"
            reply = pending.result(4).json()
            assert call("status")["status"] == "pending"
            session.pop("hostPending")
            session["turns"].append(dict(role="assistant", text=reply["text"]))
            assert save(client, 4, "sessions", branch, session).is_success
            assert call("status")["status"] == "saved"
        finally:
            host("stop", 4)
    key = uuid4()
    auth = "Bearer " + str(uuid4())
    desk_protocol.ticket(key).write_text(hashlib.sha256(auth.encode()).hexdigest())
    next_pair = client.post("/table/host/desk", json=dict(ticket=str(key))).json()["pair"]
    response = client.post("/api/table/host/mcp", headers={
        "Authorization": auth, "Accept": "application/json, text/event-stream"},
        json=dict(jsonrpc="2.0", id=1, method="tools/call", params=dict(
            name="arkham_resume_game", arguments=dict(request="resume", branch=branch, draft="未发送"))))
    assert json.loads(response.json()["result"]["content"][0]["text"])["count"] == 2
    assert "未发送" not in response.text
    assert client.post("/table/host/desk", json=dict(pair=next_pair)).json()["draft"] == "未发送"
    assert host("start", 5, mcp_pair=next_pair).is_success
    assert client.post("/table/host/desk", json=dict(resume=branch)).status_code == 409
    assert client.post("/table/host/connections", json={}).json()["active"][0]["branch"] == branch
    assert client.post("/table/host/connections", headers={"remote": "1"}, json={}).status_code == 403
    assert host("stop", 5).is_success
    assert client.post("/table/host/desk", headers={"remote": "1"}, json=dict(resume=branch)).status_code == 403
    restored = client.post("/table/host/desk", json=dict(resume=branch)).json()
    assert host("start", 5, mcp_pair=restored["pair"]).json()["auto_host"]
    assert host("stop", 5).is_success
    pending = session["hostPending"] = str(uuid4())
    session["turns"].append(dict(role="user", text="检查瓶子", hostKind="action", hostEvent=pending))
    assert save(client, 5, "sessions", branch, session).is_success
    assert client.post("/table/host/desk", json=dict(resume=branch)).status_code == 409
    retry = client.post("/table/host/desk", json=dict(resume=branch, recover_pending=True)).json()
    assert client.post("/table/host/desk", json=retry).json()["pending"] == pending
    assert host("start", 6, mcp_pair=retry["pair"]).json()["auto_host"]
    assert host("stop", 6).is_success

def test_catalog_references_and_defaults(desk):
    from backend.models import ContentPack, ContentEntry
    from backend.tests.test_character_integration import SCHEMA as sheet

    _, _, call = desk
    with config.SessionLocal() as db:
        schema = db.query(CharacterSchema).filter_by(schema_id="dnd-test").one()
        schema.document = dict(sheet, id="dnd-test")
        pack = ContentPack(schema_id="dnd-test", pack_id="example", name="Examples")
        db.add(pack)
        db.flush()
        db.add(ContentEntry(pack_id=pack.id, schema_id="dnd-test", name="光亮术", content_type="spell",
                            entry_id="light", source="example", data={"name": "光亮术", "level": 0}))
        db.commit()
    choices = call("catalog", schema_ref="dnd-test", field="spells", search="光")["choices"]
    assert choices["rows"][0]["id"] == "light"
    new = dict(name="法师", schema_ref="dnd-test", data={"spells": ["光亮术"]})
    created = call("create_characters", request="new", cards=[new])
    with config.SessionLocal() as db:
        data = db.get(Character, created["cards"][0]["id"]).data
        assert data["level"] == 1
        assert data["spells"][0]["_ref"] == "light"


def test_stdio_discovery_without_opening(monkeypatch):
    import asyncio
    import subprocess
    import sys
    from pathlib import Path
    from mcp import ClientSession
    from mcp.client.stdio import StdioServerParameters, stdio_client

    popen = subprocess.Popen.__init__

    def hidden(self, *args, **kwargs):
        kwargs["creationflags"] = kwargs.get("creationflags", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
        popen(self, *args, **kwargs)

    monkeypatch.setattr(subprocess.Popen, "__init__", hidden)

    async def discover():
        entry = Path(__file__).resolve().parents[2] / "desktop/desk_mcp.py"
        params = StdioServerParameters(command=sys.executable, args=["-I", "-B", str(entry)])
        async with stdio_client(params) as streams, ClientSession(*streams) as client:
            await client.initialize()
            names = {t.name for t in (await client.list_tools()).tools}
            assert names == {*desk_protocol.COMMANDS, "arkham_disconnect", "arkham_status", "arkham_wait", "arkham_action", "arkham_finish"}

    asyncio.run(discover())


@pytest.mark.parametrize("live", [False, pytest.param(True, marks=pytest.mark.skipif(
    os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login"))])
def test_automatic_desk_turns(desk, monkeypatch, live):
    from contextlib import asynccontextmanager
    from backend.routers import table_host
    from backend.tests.test_table_host import structured

    client, pair, call = desk
    calls, closed = [], []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Runner:
            @structured
            async def turn(self, payload):
                data = json.loads(payload)
                calls.append(data["input"])
                if data["kind"] == "query":
                    assert not tools and "keeper" not in data
                    return "场外答复"
                assert data["premise"] == "钟楼冒险"
                assert (await dispatch("set_scene", {"scene": "钟楼"}))["ok"]
                if getattr(self, "preview", None):
                    import asyncio
                    self.preview('{"narration":"回答')
                    await asyncio.sleep(0.4)
                return "回答" + str(len(calls))
        try:
            yield Runner()
        finally:
            closed.append(bool(tools))

    if not live:
        monkeypatch.setattr(table_host, "open_host", model)
    plan = call("start_game", module="m", request="autotest", player=card("安娜"),
                opening="钟楼冒险", auto_host=True)
    assert plan["auto_host"]
    branch = plan["branch"]
    actor = dict(id="pc", name="安娜", link={"id": plan["cards"][0]["id"]},
                 stats={"聆听": 50, "MP": 8}, items=[])
    session = dict(moduleId="m", mode="solo", title="钟楼", codexHost=True, turns=[],
                   state=dict(scene="钟楼", time="", goals=[], known=[], actors=[actor]))
    rev = 3
    assert save(client, rev-1, "sessions", branch, session).is_success
    token = str(uuid4())

    def host(action, **kw):
        return client.post("/table/host", json=dict(action=action, revision=rev,
                           branch=branch, token=token, **kw))

    def check(**kw):
        return client.post("/table/host/binding", json=dict(branch=branch, revision=rev, **kw)).json()

    from backend.auth import CurrentUser, get_current_user
    from fastapi import Request
    with config.SessionLocal() as db:
        db.connection().exec_driver_sql("INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
                                        "VALUES ('phone','one','test','2099-01-01 00:00:00')")
        db.commit()

    def login(request: Request):
        return CurrentUser("one", "one", "admin", session_id="phone" if "remote" in request.headers else None)
    client.app.dependency_overrides[get_current_user] = login

    def phone(route="binding", stream=False, **kw):
        headers = {"remote": "phone"}
        if stream:
            headers["Accept"] = "application/x-ndjson"
        return client.post("/table/host/mobile/" + route, headers=headers,
                           json=dict(branch=branch, revision=rev, **kw))

    assert host("start", mcp_pair=pair, remember=True).is_success
    info = phone().json()
    assert set(info) == {"status", "play_id", "provider"} and info["status"] == "connected"
    assert info["play_id"] not in (token, check()["grant"])
    assert phone(resume=True).status_code == 422
    assert client.post("/table/host/mobile/binding", headers={"remote":"1"},
                       json=dict(branch=branch, revision=rev)).status_code == 403
    assert client.post("/table/host", headers={"remote":"phone"},
                       json=dict(branch=branch, action="stop", token=token)).status_code == 403
    assert check()["token"] == token
    assert check(restore=True)["provider"] == "auto"
    assert client.post("/table/host/binding", headers={"remote":"1"},
                       json=dict(branch=branch, revision=rev)).status_code == 403
    assert not calls
    assert call("wait", seconds=0) == dict(status="waiting", auto_host=True)
    assert "error" in call("finish", turn="foreign", narration="不要重复提交")
    assert "error" in call("action", turn="foreign", request="x", name="read_module", arguments={})
    inputs = ["我走到钟楼外，抬头看看钟面。", "我看看脚边的石板。"]
    if not live:
        inputs.insert(1, "这是哪里？")
    try:
        for text in inputs:
            query = text.endswith("？")
            event = session["hostPending"] = str(uuid4())
            session["turns"].append(dict(role="user", text=text, hostKind="query" if query else "action",
                                         hostEvent=event, privateTo="player" if query else None))
            assert save(client, rev, "sessions", branch, session).is_success
            rev += 1
            if text == inputs[0]:
                assert phone("turn", action="stop", event=event, play_id=info["play_id"]).status_code == 422
                assert phone("turn", action="turn", event=event, play_id=str(uuid4())).status_code == 409
                response = phone("turn", stream=True, action="turn", event=event, play_id=info["play_id"])
            else:
                response = host("turn", event=event)
            assert response.is_success, response.text
            if text == inputs[0]:
                frames = [json.loads(line) for line in response.iter_lines()]
                assert len(frames) > 1 and all(set(f) == {"preview"} for f in frames[:-1])
                reply = frames[-1]["reply"]
                assert reply["text"].startswith(frames[0]["preview"])
            else:
                reply = response.json()
            assert reply["text"] and reply["event"] == event
            if not query:
                assert host("turn", event=event).json() == reply
            session.pop("hostPending")
            session["turns"].append(dict(role="assistant", text=reply["text"], privateTo="player" if query else None))
            assert save(client, rev, "sessions", branch, session).is_success
            rev += 1
        status = call("status")
        assert call("wait", receipt=status.pop("lastReceipt"))["status"] == "saved"
        assert status == dict(status="saved", active=True, branch=branch, auto_host=True, responding=False, bound=True)
        if not live:
            assert calls == inputs
    finally:
        host("stop")
    if not live:
        assert closed == [False, True]
        assert check(restore=True)["status"] == "paused"
        assert phone().json()["status"] == "paused"
        monkeypatch.setattr("backend.services.host_runtime.executable", lambda: "codex")
        restored = check(restore=True, resume=True)
        assert restored["status"] == "connected" and restored["token"] != token
        assert check()["grant"] == restored["grant"]
        assert calls == inputs
        client.portal.call(table_host.close_all)
        assert check()["status"] == "offline"
        mobile = phone().json()
        assert mobile["status"] == "connected" and mobile["play_id"] != info["play_id"]
        restarted = check(restore=True)
        assert restarted["status"] == "connected" and restarted["grant"] != restored["grant"]
        assert calls == inputs
        token = restarted["token"]
        host("stop")


def test_preparation_and_workspace(desk):
    from backend.services import host_mcp, prop_actions
    client, pair, call = desk
    with config.SessionLocal() as db:
        db.connection().exec_driver_sql("INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
                                        "VALUES ('local','one','test','2099-01-01 00:00:00')")
        db.commit()
    host_mcp.pairs[pair].user.session_id = "local"
    result = call("workspace")
    assert result.get("tools"), result
    assert "personal_read" in result["campaignTools"]
    name = result["tools"][0]["name"]
    assert call("workspace", operation="schema", tool=name)["name"] == name
    assert "error" in call("workspace", operation="call", tool="personal_read")
    assert "media" in call("media", kind="token")
    assert "create" in call("preparation", action="schema")
    assert save(client, 2, "modules", "src", dict(title="测试",source="原文")).is_success
    task = call("preparation", action="create", arguments=dict(module="src", document="@source",
                revision=3, service="local", minutes=5, max_requests=2, request_id=str(uuid4())))
    assert "id" in task, task
    assert call("preparation", action="status", task_id=task["id"])["state"] == "active"
    assert "error" not in call("preparation", action="continue", task_id=task["id"],
                               arguments=dict(offset=0,request_id=str(uuid4())))
    rev = call("scene_library", module="m")["revision"]
    entry = dict(name="信", id="letter", kind="线索", text="封蜡")
    assert "error" in call("save_entries", module="m", revision=rev,
                           entries=[dict(entry,links=[dict(to="bad",label="去向")])])
    rev2 = call("save_entries", module="m", revision=rev, entries=[entry])["revision"]
    assert call("scene_library", module="m", entry_id="letter")["entry"]["secret"]
    p = dict(id="a", kind="panel", name="纸条", trigger="打开", entries=["letter"],
             panel=dict(kind="document",text="明天见"))
    assert "error" in call("save_plans", module="m", revision=rev, plans=[p])
    assert call("save_plans", module="m", revision=rev2, plans=[p])["saved"] == ["a"]
    plan = call("scene_library", module="m", plan_id="a")["plan"]
    module = dict(entries=[entry],scenePlans=[plan])
    library = call("scene_library", module="m")
    saved = call("map_plan", module="m", action="save", revision=library["revision"],
                 plan=dict(start="a", rooms=[dict(id="a",name="书房",points=[[0,0],[4,0],[4,4],[0,4]])]))
    assert "version" in saved, saved
    assert not call("scene_library",module="m")["mapVersion"]
    assert call("map_plan",module="m",action="load",version=saved["version"])["plan"]["start"] == "a"
    assert not prop_actions.prepared(module)
    plan["ready"] = True
    assert prop_actions.find_plans(module, {}, "纸条", 0)["total"] == 1
    assert prop_actions.panel_arguments(module, "a", "item1", "")["text"] == "明天见"


def test_deployment_visibility():
    from backend.services.prop_actions import show_deployment
    plan = dict(id="a",ready=True,trigger="战斗",kind="battle",media=["map:m"],
                units=[dict(x=5,y=10,side="玩家",entry="secret"),
                       dict(x=6,y=15,side="敌方",hidden=True,token="token:t")])
    module = dict(scenePlans=[plan])
    reply = {}
    media = dict(image1=dict(kind="map",id="m"))
    assert "error" in show_deployment(module,{},reply,"a",True)
    assert "error" in show_deployment(module,media,reply,"a",False)
    assert not reply
    assert show_deployment(module,media,reply,"a",True)["queued"]
    assert reply == dict(media=dict(image="m",deployment=[dict(x=5,y=10,side="玩家",token=None)]))


def test_deployment_art_preserves_story_scope():
    from backend.services.keeper_store import Journal
    game = dict(id="s",moduleId="m",turns=[{"_origin":{"id":"t"}}],state=dict(actors=[dict(id="one")]))
    def snapshot(**module):
        return Journal("owner",game,"g",1,None,module)
    added = snapshot(resources=[dict(kind="token", id="sprite")])
    assert snapshot().base in added.art_variants
    assert added.scope == snapshot(resources=[]).scope
    assert snapshot(resources=[dict(kind="audio",id="music")]).base not in added.art_variants | {added.base}


def test_desk_generation_and_archive(desk, tmp_path, monkeypatch):
    from backend.services import host_mcp, prop_art
    from backend.services.library_fs import paths
    from backend.routers import table_media
    from backend.tests.test_prop_art import ASSET
    client,pair,call = desk
    assert "error" in call("manage")
    with config.SessionLocal() as db:
        db.connection().exec_driver_sql("INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
                                        "VALUES ('local','one','test','2099-01-01 00:00:00')")
        db.commit()
    host_mcp.pairs[pair].user.session_id="local"
    assert call("staging",action="append",name="one.png",data="YWJj")["size"]==3
    assert "error" in call("staging",action="append",name="../x",data="YWJj")
    assert "error" in call("staging",action="append",name="one.png",data="YWJj")
    monkeypatch.setattr(paths,"LIBRARY_PATH",str(tmp_path))
    monkeypatch.setattr(table_media,"THUMB_DIR",str(tmp_path))
    monkeypatch.setattr(table_media.env,"DATA_PATH",str(tmp_path))
    monkeypatch.setenv("ARKHAM_PROP_IMAGE_KEY","fake")
    monkeypatch.setattr(prop_art,"render",lambda _: (ASSET/"watch-v1.png").read_bytes())
    module=dict(title="测试",system="coc",entries=[dict(id="letter",kind="物品",name="信")])
    assert save(client,2,"modules","src",module).is_success
    key=call("artwork",module="src",action="configure",scope="prep",limit=1)["items"][0]["key"]
    result=call("artwork",module="src",action="generate",entry="letter",revision=3,archive=True,key=key)
    assert "asset" in result,result
    assert not result["asset"]["id"].startswith("draft-")
    assert call("scene_library",module="src")["media"]["rows"][0]["entryId"]=="letter"
    assert call("artwork",module="src")["spent"]==1


def test_deployment_roundtrip(desk):
    _, _, call = desk
    def read():
        return call("scene_library", module="m", plan_id="hall")
    args = dict(module="m", revision=read()["revision"], plans=[
        dict(id="hall", kind="explore", entries=[], name="大厅", trigger="", related=["guard"]),
        dict(id="guard", kind="battle", entries=[], name="守卫", trigger="", related=["hall"],
             units=[dict(x=20, y=30, side="敌方", hidden=True)])])
    result = call("save_plans", **args)
    assert result["saved"] == ["guard", "hall"], result
    assert read()["plan"]["related"] == ["guard"]
    args.update(plans=[], remove_map_plans=["guard"])
    assert "error" in call("save_plans", **args)
    args.update(revision=result["revision"])
    assert call("save_plans", **args)["removed"] == ["guard"]
    assert read()["plan"]["related"] == []


def test_story_members_and_request_prompt(desk, monkeypatch, tmp_path):
    client, _, call = desk
    monkeypatch.setattr(desk_protocol, "ticket", lambda key: tmp_path / (str(key)+".launch"))
    key = uuid4()
    path = desk_protocol.ticket(key)
    path.write_text("a"*64)
    url = "/table/host/desk"
    assert client.post(url+"/pending", headers={"remote":"1"}).status_code == 403
    assert client.post(url+"/pending").json()["ticket"] == str(key)
    assert path.exists() and path.with_suffix(".seen").exists()
    assert client.post(url, json=dict(ticket=str(key),cancel=True)).json()["status"] == "cancelled"
    assert not path.exists()
    rev = call("stories")["revision"]
    args = dict(action="save", name="海岸", modules=["m"], revision=rev, request_id=str(uuid4()))
    result = call("stories", **args)
    assert result["revision"] == rev+1, result
    assert call("stories", **args) == result
    assert "error" in call("stories", **dict(args, modules=[]))
    assert "error" in call("stories", **dict(args, request_id=str(uuid4()), revision=rev+1,
                                            name="跨集", modules=["m","unknown"]))
    assert call("stories", story_id=result["story_id"])["stories"][0]["modules"] == ["m"]
    assert call("stories", **dict(args, story_id=result["story_id"], revision=rev+1,
                                  modules=[], request_id=str(uuid4())))["modules"] == []
    assert call("scene_library", module="m")["module"] == "m"
    again = call("stories", **dict(args, story_id=result["story_id"], revision=rev+2, request_id=str(uuid4())))
    delete = dict(action="delete", story_id=result["story_id"], revision=again["revision"], request_id=str(uuid4()))
    assert "error" in call("stories", **dict(delete, revision=rev))
    removed = call("stories", **delete)
    assert removed["deleted"] and call("stories", **delete) == removed
    assert not call("stories", story_id=result["story_id"])["stories"]
    assert call("scene_library", module="m")["module"] == "m"
    assert "error" not in call("stories", **dict(args, revision=removed["revision"], request_id=str(uuid4())))


def test_edit_media_and_source_book(desk):
    client, _, call = desk
    module = dict(title="港口", system="dnd", entries=[dict(id="e", kind="地点", name="港湾")],
                  assets=[dict(id="a", kind="gallery", title="图", public=True)],
                  documents=[dict(id="b", title="原书", first=16, last=22, text="港口")])
    assert save(client, 2, "modules", "src", module).is_success
    args = dict(module="src", key="gallery:a", revision=3)
    assert "error" in call("edit_media", **args, entry_id="unknown")
    result = call("edit_media", **args, entry_id="e", title="洞穴")
    assert result.get("revision") == 4 and not result["public"], result
    assert "error" in call("edit_media", **args, title="stale")
    rows = {r["id"]: r for r in call("scene_library", module="src")["media"]["rows"]}
    assert rows["book:b"]["name"] == "原书"
    assert rows["gallery:a"]["name"] == "洞穴" and rows["gallery:a"]["entryId"] == "e"
    args["revision"] = 4
    assert call("edit_media", **args, entry_id=None)["entryId"] is None
