import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from backend.auth import CurrentUser
from backend.services import desk_protocol as p, desk_tools as tools
from backend.tests.test_maps_vtt_authoring import authored_map as authored_map, _doc


def test_vtt_and_management(admin_id, authored_map):
    ctx = SimpleNamespace(user=CurrentUser(admin_id,"admin","admin",session_id="local"), files={}, operations={})
    def run(cmd):
        return asyncio.run(tools.execute(ctx,cmd))
    key = authored_map.id
    listing = run(p.Manage(group="maps",search="authoring"))
    assert listing["total"] >= 2, listing
    op = next(r["operation"] for r in listing["rows"] if r["operation"].startswith("GET"))
    assert "schema" in run(p.Manage(operation=op,action="schema"))
    result = run(p.Manage(operation=op,action="call",path=dict(map_id=key)))
    assert result["status"] == 200, result
    with pytest.raises(HTTPException):
        run(p.Manage(operation="POST /api/auth/login",action="call"))
    cmd = p.Vtt(map_id=key)
    before = run(cmd)
    change = p.Vtt(map_id=key,action="save",revision=before["revision"],data=_doc())
    assert run(change)["map"]["wall_count"]==1
    with pytest.raises(HTTPException):
        run(change)
    current = run(cmd)
    light = dict(position=dict(x=3, y=4), range=5)
    edits = [dict(op="add", layer="lights", value=light),
             dict(op="set", layer="grid_offset", value=dict(x=5, y=4))]
    def batch(action="patch", steps=edits):
        return run(p.Vtt(map_id=key, action=action, revision=current["revision"], edits=steps))
    assert batch("preview")["saved"] is False
    with pytest.raises(HTTPException):
        batch(steps=[*edits, dict(op="remove", layer="lights", index=9)])
    assert run(cmd) == current
    result = batch()
    assert result["map"]["data"]["lights"][0]["range"] == 5
    assert result["map"]["data"]["grid_offset"]["x"] == 5
    assert result["map"]["wall_count"] == 1
    with pytest.raises(HTTPException):
        batch()
    file = run(p.Vtt(map_id=key,action="export"))
    assert run(p.Staging(action="read",name=file["file"]))["size"]>0
    write = op.replace("GET ","PUT ")
    body = p.Manage(operation=write,action="call",path=dict(map_id=key),body=dict(data=_doc()),request="once")
    assert run(body)["status"]==200
    assert run(body)==run(body)
    import json,base64
    blob=json.dumps(dict(data=_doc())).encode()
    for pos in range(0,len(blob),35):
        run(p.Staging(action="append",name="edit.json",offset=pos,data=base64.b64encode(blob[pos:pos+35]).decode()))
    staged=body.model_copy(update=dict(request="file",body=None,body_file="edit.json"))
    assert run(staged)["status"]==200
    run(p.Staging(action="append",name="edit.json",offset=len(blob),data="IA=="))
    with pytest.raises(HTTPException):
        run(staged)
    with pytest.raises(HTTPException):
        run(body.model_copy(update={"body":{"data":None}}))


def test_live_board_is_private_and_branch_local():
    from backend.services import host_deployment as live
    from backend.services.keeper import Encounter
    plan = dict(id="b",ready=True,trigger="战斗",kind="battle",media=["map:m"],
                units=[dict(x=5,y=10,side="玩家"),dict(x=40,y=60,side="敌方",hidden=True,entry="spy")])
    combat=dict(id=1,order=["pc","spy"],round=1,current="pc")
    state=dict(combat=combat,npcs=dict(spy=dict(hp=4)))
    seat = SimpleNamespace(module_data=dict(scenePlans=[plan]),media=dict(image1=dict(kind="map",id="m")),
                           encounter=Encounter(state,{},None),scene="大厅",reply={},team=None)
    assert live.attach(seat,"b")["queued"]
    assert live.act(seat,"bind_piece",dict(slot=2,actor="spy"))["updated"]
    assert len(live.project(seat)["units"])==1
    assert live.act(seat,"move_piece",dict(slot=1,x=17,y=9))["updated"]
    assert plan["units"][0]["x"]==5
    assert "error" in live.act(seat,"move_piece",dict(slot=2,x=8,y=4))
    seat.reply={}
    combat.update(current="spy",round=2)
    assert live.act(seat,"move_piece",dict(slot=2,x=8,y=4))["updated"]
    assert live.act(seat,"piece_visibility",dict(slot=2,hidden=False))["updated"]
    view=live.project(seat)
    assert view["round"]==2 and view["units"][1]["active"] and view["units"][1]["x"]==8
    assert "spy" not in str(view)
    state["npcs"]["spy"]["hp"]=0
    assert live.project(seat)["units"][1]["down"]
    del state["combat"]
    assert live.project(seat) is None
    assert "deployment" not in state


def test_management_registry_schemas(admin_id):
    from backend.services.desk_manage import catalog, endpoint
    user=CurrentUser(admin_id,"admin","admin",session_id="local")
    operations=set()
    for item,r in catalog():
        method=item["operation"].split()[0]
        assert item["operation"] not in operations
        operations.add(item["operation"])
        assert not r.path.startswith(("/api/auth/","/api/api-keys","/api/table/host","/api/table/prep/tasks"))
        assert method.lower() in endpoint(r,method,user).openapi()["paths"][r.path_format]
    assert len(operations)>100


def test_bounded_transfer(monkeypatch):
    from fastapi import FastAPI
    from backend.services import desk_manage
    app=FastAPI()
    @app.get("/large")
    def large():
        return ["a"*256]
    monkeypatch.setattr(desk_manage,"LIMIT",128)
    with pytest.raises(HTTPException) as error:
        asyncio.run(desk_manage.request_local(app,"GET","/large",{},{}))
    assert error.value.status_code==413
