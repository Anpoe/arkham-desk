"""Synthetic, scope-aware approvals and retries against the real app."""
import json

import pytest

from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_personal_mcp import bridge as bridge
from backend.tests.test_campaign_protocol import grant
from backend.tests.test_stage import put,link
from backend.tests._mcp import call_error, call_text


def read(p,key,section,**kwargs):
    return json.loads(call_text(p.m,key,"personal_read",dict(campaign_id=p.cid,section=section,**kwargs)))


def proposal(p,key,action,**kwargs):
    args=dict(action=action,campaign_id=p.cid,request_id=uid(),revision=p.read(p.c)["revision"],**kwargs)
    assert json.loads(call_text(p.m,key,"personal_propose",args))["status"]=="pending"
    return next(r for r in p.inbox() if r["draft"]["request_id"]==args["request_id"])


def decision(p,row,**kwargs):
    return p.client.post(p.panel+"/decision",headers=p.h,json=dict(
        request_id=row["draft"]["request_id"],proof=row["proof"],approve=True,**kwargs))


def approved(p,key,action,**kwargs):
    row=proposal(p,key,action,**kwargs)
    assert row["can_apply"],row
    assert decision(p,row).is_success
    assert decision(p,row).is_success
    return ticket(p,key,row)


def ticket(p,key,row):
    return json.loads(call_text(p.m,key,"personal_receipt",dict(
        campaign_id=p.cid,request_id=row["draft"]["request_id"])))


def test_selection_and_undo_preserve_used_person(bridge):
    p=bridge
    key=grant(p,"prepare")
    place=p.send(p.c,"place",label="Gate")["ids"][0]
    scene=p.send(p.c,"scene",label="Dusk",target=place)["ids"][0]
    second=p.send(p.c,"scene",label="Dawn",target=place)["ids"][0]
    existing=p.send(p.c,"person",label="Old")["ids"][0]
    p.send(p.c,"cast",target=scene,selections=[dict(person=existing)])
    row=proposal(p,key,"cast",target=scene,selections=[
        dict(person=existing),dict(original="New"),dict(original="Keep"),dict(original="Ignored")])
    assert decision(p,row,selected=[99]).status_code==422
    assert decision(p,row,selected=[0,1,2]).json()=="partial"
    receipt=ticket(p,key,row)
    assert receipt["result"]["created"]==2 and receipt["result"]["added"]==2
    keep=receipt["effect"]["cast"][2]["person"]
    p.send(p.c,"cast",target=second,selections=[dict(person=keep)])
    undo=approved(p,key,"undo_cast",target=row["draft"]["request_id"])
    assert [x["remove_person"] for x in undo["effect"]["items"]]==[False,True,False]
    assert {r["label"] for r in p.read(p.c)["objects"] if r["kind"]=="person"}=={"Old","Keep"}
    assert len(p.read(p.c)["appearances"])==2
    approved(p,key,"purpose",target=second,person=keep,body="Lookout")
    approved(p,key,"attitude",target=keep,body="Friendly")
    approved(p,key,"remove",target=second,person=keep)
    assert len(p.read(p.c)["appearances"])==1
    assert not p.read(p.c)["meetings"]


def test_wiki_approval_and_impact(bridge):
    p=bridge
    key=grant(p,"wiki_only")
    assert read(p,key,"status")["propose"]==["wiki_create","wiki_update"]
    call_error(p.m,key,"personal_propose",dict(
        action="person",label="A",campaign_id=p.cid,request_id=uid(),revision=0))
    row=proposal(p,key,"wiki_create",label="Watch",body="[[Sewer]]")
    assert not row["can_apply"] and row["changes"]["stubs"]==["Sewer"]
    assert decision(p,row).status_code==409
    assert not read(p,key,"search",kind="wiki")["total"]
    receipt=approved(p,key,"wiki_create",label="Watch",body="[[Sewer]]",allow_stubs=True)
    assert len(receipt["effect"]["created_links"])==1
    row=next(x for x in read(p,key,"search",kind="wiki")["items"] if x["name"]=="Watch")
    detail=read(p,key,"detail",target=row["locator"])["items"][0]
    edited=approved(p,key,"wiki_update",target=row["id"],digest=detail["digest"],body="New")
    assert edited["effect"]["before"]=="[[Sewer]]"
    assert not proposal(p,key,"wiki_update",target=row["id"],digest=detail["digest"],body="Stale")["can_apply"]
    assert len(p.read(p.c)["objects"])==0


def test_reclassify_note_and_complete(bridge):
    p=bridge
    key=grant(p,"prepare","play")
    place=p.send(p.c,"place",label="Port")["ids"][0]
    note=p.send(p.c,"note",body="One")["ids"][0]
    row=proposal(p,key,"revise_note",target=place,resource=note,body="Two")
    assert decision(p,row,correction="Owner").is_success
    assert p.read(p.c)["notes"]==[dict(id=note,body="Owner",target=place)]
    sid=p.play(p.c,"start")
    task=approved(p,key,"task",session_id=sid,body="Find")["result"]["record_id"]
    assert approved(p,key,"complete",session_id=sid,target=task)["result"]["record_id"]==task


def test_repair_after_original_commit(bridge,monkeypatch):
    from backend.services.campaigns import original_edits
    from fastapi import HTTPException
    p=bridge
    key=grant(p,"original")
    mid=uid()
    put(p,mid,dict(title="Source",system="dnd"))
    link(p,p.c,mid)
    person=p.send(p.c,"person",label="Iris")["ids"][0]
    src=read(p,key,"search",kind="module")["items"][0]
    digest=read(p,key,"detail",target=src["locator"])["items"][0]["digest"]
    row=proposal(p,key,"edit_entries",person=person,edits=[
        dict(module_id=mid,digest=digest,name="Iris",kind="人物",text="At the gate")])
    assert row["can_apply"]
    def fail(*args):
        raise HTTPException(409,"Lost link")
    with monkeypatch.context() as m:
        m.setattr(original_edits,"back_link",fail)
        assert decision(p,row).status_code==409
    retry=p.inbox()[0]
    assert retry["changes"]["recover"]
    assert ticket(p,key,retry)["link_pending"]
    assert read(p,key,"recent")["items"][0]["original_saved"]
    assert decision(p,retry).is_success
    source=read(p,key,"sources")["items"]
    assert len(source)==1 and source[0]["entry"]["name"]=="Iris"
    assert p.read(p.c)["objects"][0]["status"]=="linked"


def test_resolve_duplicate_source_and_keep_local_history(bridge):
    p=bridge
    key=grant(p,"prepare")
    mid=uid()
    put(p,mid,dict(title="Port",entries=[
        dict(id=uid(),name="Arlo",kind="人物",identity=role) for role in ("guard","trader")]))
    link(p,p.c,mid)
    place=p.send(p.c,"place",label="Port")["ids"][0]
    scene=p.send(p.c,"scene",target=place,label="Gate")["ids"][0]
    a,b=p.read(p.c)["candidates"]
    unresolved=proposal(p,key,"cast",target=scene,selections=[dict(source=a["source"])])
    assert not unresolved["can_apply"] and decision(p,unresolved).status_code==409
    assert not p.read(p.c)["appearances"]
    selected=approved(p,key,"cast",target=scene,selections=[dict(source=a["source"],confirmed=True)])
    person=selected["effect"]["cast"][0]["person"]
    approved(p,key,"attitude",target=person,body="Friend")
    sid=p.play(p.c,"start")
    approved(p,key,"arrive",target=place,session_id=sid)
    approved(p,key,"meet",target=person,session_id=sid)
    before=p.read(p.c)
    approved(p,key,"unlink_source",target=person)
    approved(p,key,"rebind",target=person,source=b["source"],confirmed=True)
    after=p.read(p.c)
    obj=next(x for x in after["objects"] if x["id"]==person)
    assert obj["source"]==b["source"] and obj["attitude"]=="Friend"
    assert after["appearances"]==before["appearances"] and after["meetings"]==before["meetings"]
