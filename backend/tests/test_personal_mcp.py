import json
import pytest

from backend.services.campaigns import connection
from backend.tests.test_preparation import prep as prep, uid
from backend.tests._mcp import make_key, call_text, call_error, result_of, rpc


@pytest.fixture
def bridge(prep,monkeypatch):
    monkeypatch.setattr("backend.routers.mcp.personal.local", lambda request: True)
    p=prep
    connection.enabled_owners.add(p.actor["actor"])
    p.c=p.new()
    p.cid=p.c.split("/")[-2]
    p.panel=p.c+"/connections"
    p.grant=lambda mode:p.client.post(p.panel,headers=p.h,json=dict(**p.actor,mode=mode)).json()
    p.inbox=lambda:p.client.get(p.panel,headers=p.h).json()["drafts"]
    p.confirm=lambda row:p.client.post(p.panel+"/decision",headers=p.h,json=dict(
        approve=True,request_id=row["draft"]["request_id"],proof=row["proof"]))
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from backend.routers.mcp import router
    app=FastAPI()
    app.include_router(router)
    with TestClient(app,base_url="http://127.0.0.1",client=("127.0.0.1",50001)) as m:
        p.m=m
        try:
            yield p
        finally:
            connection.enabled_owners.discard(p.actor["actor"])


def test_authority(bridge):
    p=bridge
    old=make_key(p.client,p.h,{"*":"write"})
    assert not any(t["name"].startswith("personal_") for t in result_of(p.m,old,"tools/list")["tools"])
    call_error(p.m,old,"personal_read",{})
    ro=p.grant("read")
    key=ro["key"]
    assert {t["name"] for t in result_of(p.m,key,"tools/list")["tools"]}=={"personal_read","personal_receipt"}
    assert result_of(p.m,key,"resources/list")["resources"]==[]
    assert result_of(p.m,key,"prompts/list")["prompts"]==[]
    assert p.client.get(p.c,headers={"X-API-Key":key}).status_code==403
    assert json.loads(call_text(p.m,key,"personal_read",{}))["campaign_id"]==p.cid
    call_error(p.m,key,"personal_read",dict(campaign_id=p.new().split("/")[-2]))
    call_error(p.m,key,"personal_propose",{})
    assert p.client.delete(p.panel+"/"+ro["id"],headers=p.h).is_success
    assert rpc(p.m,key,"tools/list").status_code==401


def test_drafts(bridge):
    p=bridge
    draft=p.grant("draft")["key"]
    key=p.grant("review")["key"]
    arg=dict(request_id=uid(),campaign_id=p.cid,revision=0,action="prepare_note",body="A")
    call_text(p.m,draft,"personal_propose",arg)
    assert p.confirm(p.inbox()[0]).status_code==409
    assert not p.read(p.c)["notes"]
    arg["request_id"]=uid()
    call_text(p.m,key,"personal_propose",arg)
    call_error(p.m,key,"personal_propose",dict(arg,body="B"))
    row=p.inbox()[0]
    assert p.confirm(dict(row,proof="changed")).status_code==409
    assert p.confirm(row).is_success
    assert p.confirm(row).is_success
    assert len(p.read(p.c)["notes"])==1
    ticket=dict(campaign_id=p.cid,request_id=arg["request_id"])
    call_error(p.m,draft,"personal_receipt",ticket)
    assert json.loads(call_text(p.m,key,"personal_receipt",ticket))["status"]=="applied"
    assert p.client.get(p.c,headers=p.h).is_success


def test_atomic(bridge):
    p=bridge
    key=p.grant("review")["key"]
    place=p.send(p.c,"place",label="Quay")["ids"][0]
    scene=p.send(p.c,"scene",label="Dawn",target=place)["ids"][0]
    people=[p.send(p.c,"person",label=str(i))["ids"][0] for i in range(3)]
    before=p.read(p.c)
    arg=dict(request_id=uid(),campaign_id=p.cid,revision=before["revision"],action="cast",
             target=scene,selections=[dict(person=i) for i in people])
    call_text(p.m,key,"personal_propose",dict(arg,request_id=uid(),selections=arg["selections"]+[dict(person=uid())]))
    assert p.confirm(p.inbox()[0]).status_code==409
    assert p.read(p.c)==before
    call_text(p.m,key,"personal_propose",arg)
    row=p.inbox()[0]
    assert p.confirm(row).is_success
    assert p.confirm(row).is_success
    assert len(p.read(p.c)["appearances"])==3
    p.send(p.c,"remove",target=scene,person=people[0])
    data=json.loads(call_text(p.m,key,"personal_read",dict(campaign_id=p.cid,section="preparation")))
    assert len([x for x in data["items"] if x["type"]=="appearance"])==2

def test_stale_decision_and_revocation(bridge):
    p=bridge
    cap=p.grant("review")
    a=dict(request_id=uid(),campaign_id=p.cid,revision=0,action="prepare_note",body="first")
    call_text(p.m,cap["key"],"personal_propose",a)
    before=p.inbox()[0]
    p.send(p.c,"note",body="manual")
    assert p.confirm(before).status_code==409
    assert [x["body"] for x in p.read(p.c)["notes"]]==["manual"]
    assert p.client.delete(p.panel+"/"+cap["id"],headers=p.h).is_success
    assert p.confirm(before).status_code==409
    assert not p.inbox()[0]["can_apply"]
    assert rpc(p.m,cap["key"],"tools/list").status_code==401


def test_connection_expiry_and_archive(bridge):
    from datetime import datetime, timezone, timedelta
    from backend.config import SessionLocal
    from backend.models import ApiKey,Campaign
    p=bridge
    cap=p.grant("review")
    with SessionLocal() as db:
        db.get(Campaign,p.cid).is_archived=True
        db.commit()
    call_error(p.m,cap["key"],"personal_read",{})
    assert p.client.get(p.panel,headers=p.h).status_code==409
    with SessionLocal() as db:
        db.get(Campaign,p.cid).is_archived=False
        db.get(ApiKey,cap["id"]).expires_at=datetime.now(timezone.utc)-timedelta(minutes=1)
        db.commit()
    assert rpc(p.m,cap["key"],"tools/list").status_code==401


def test_original_collision_rolls_back(bridge):
    p=bridge
    cap=p.grant("review")
    place=p.send(p.c,"place",label="Harbour")["ids"][0]
    scene=p.send(p.c,"scene",label="Desk",target=place)["ids"][0]
    before=p.read(p.c)
    a=dict(request_id=uid(),campaign_id=p.cid,revision=before["revision"],action="cast",target=scene,
           selections=[dict(original="Iris"),dict(original="iris")])
    call_text(p.m,cap["key"],"personal_propose",a)
    assert p.confirm(p.inbox()[0]).status_code==409
    assert p.read(p.c)==before



def test_desktop_campaign_review_without_api_key(bridge):
    from backend.services.desk_workspace import workspace
    from backend.services.desk_protocol import Workspace
    from backend.auth import CurrentUser
    p = bridge
    user = CurrentUser(p.actor["actor"], "desk", "admin")
    def invoke(tool, **args):
        result = workspace(user, Workspace(operation="call", campaign_id=p.cid, tool=tool, arguments=args))
        assert "error" not in result, result
        return json.loads(result["content"][0]["text"])
    assert invoke("personal_read")["campaign_id"] == p.cid
    invoke("personal_propose",request_id=uid(),campaign_id=p.cid,revision=0,action="prepare_note",body="Note")
    assert p.confirm(p.inbox()[0]).is_success
    assert len(p.read(p.c)["notes"]) == 1
