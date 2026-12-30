"""Human-confirmed external recaps. All people, books and text are synthetic."""
import json
from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_personal_mcp import bridge as bridge
from backend.tests.test_campaign_protocol import grant
from backend.tests.test_stage import put,link,LIB
from backend.tests.test_review_actions import read,proposal,decision,ticket,approved
from backend.tests.test_server_sheets import _clean as sheet_cleanup


def test_settled_play_records_can_only_be_cited(bridge):
    p=bridge
    key=grant(p,"memory")
    sid=p.play(p.c,"start")
    for name in ("艾拉","诺克"):
        approved(p,key,"guest",session_id=sid,label=name)
    a,b=[r["id"] for r in read(p,key,"party")["items"]]
    lot=uid()
    def write(action,body):
        cmd=p.cmd(p.c,action,session_id=sid,body=body)
        response=p.client.post(p.c,headers=p.h,json=cmd)
        assert response.is_success,response.text
        return response.json()["record_id"]
    for operation,result,movement in [
        ("gift","维斯卡把护符给了艾拉",dict(lot=lot,recipient=a)),
        ("transfer","艾拉再赠给诺克",dict(lot=lot,sender=a,recipient=b)),
        ("buy","艾拉向商人购买护符",dict(lot=uid(),recipient=a))
    ]:
        change=dict(version=1,category="item",key="pin",name="护符",result=result,detail="",
                    scene_key="s",scene_name="Pier",move=dict(operation=operation,quantity=1,**movement))
        if operation=="buy":
            change.update(category="sale",key="stock",sale=dict(
                buyer="艾拉",seller="商人",stock=1,sold=1,price=1,currency="gp"))
        rid=write("change",json.dumps(change,ensure_ascii=False))
        before=read(p,key,"party")["items"]
        entry=dict(kind="gain",item="护符",recipient=a,text=result,quote=result,source=rid)
        if operation=="transfer":
            entry.update(kind="transfer",**movement)
        row=proposal(p,key,"recap",session_id=sid,memories=[entry])
        assert row["reason"]=="alreadySettled" and not row["can_apply"]
        assert decision(p,row).status_code==409
        check=ticket(p,key,row)
        assert check["settled_record"]==rid and "kind=fact" in check["next"]
        assert not proposal(p,key,"recap",session_id=sid,memories=[dict(entry,source="external:paste")])["can_apply"]
        approved(p,key,"recap",session_id=sid,memories=[dict(
            kind="fact",source=rid,quote=result,text=result,settled_record=rid,people=[a])])
        assert read(p,key,"party")["items"]==before
    paraphrase = "维斯卡答应付750齐诺，护符交给艾拉。"
    source = write("note", paraphrase)
    duplicate = dict(kind="gain", item="护符", recipient=a, text="收到护符",
                     quote=paraphrase, source=source)
    row = proposal(p,key,"recap",session_id=sid,memories=[duplicate])
    assert row["reason"] == "alreadySettled" and not row["can_apply"]
    assert decision(p,row).status_code == 409
    assert read(p,key,"party")["items"] == before
    original="诺克在岸边捡到一条绳子"
    note=write("note",original)
    approved(p,key,"recap",session_id=sid,memories=[dict(
        kind="gain",item="绳子",recipient=b,text=original,quote=original,source=note)])
    assert [len(x["items"]) for x in read(p,key,"party")["items"]]==[1,2]


def test_guest_transfer_evidence_and_later_correction(bridge):
    p=bridge
    key=grant(p,"memory")
    sid=p.play(p.c,"start")
    def save(*rows):
        return approved(p,key,"recap",session_id=sid,memories=rows)["effect"]["events"]
    def draft(*rows):
        return proposal(p,key,"recap",session_id=sid,memories=rows)

    for name in ("维斯卡","艾拉","诺克"):
        approved(p,key,"guest",session_id=sid,label=name)
    a,b,c=[r["id"] for r in read(p,key,"party")["items"]]
    source="external:session8-1"
    gain=dict(kind="gain",text="取得护符",quote="维斯卡拿到了护符",recipient=a,item="护符",source=source)
    first,=save(gain)
    lot=first["lot"]
    duplicate=draft(dict(gain,text="他拿到了一枚护符"))
    assert duplicate["reason"]=="duplicate" and not duplicate["can_apply"]
    assert decision(p,duplicate).status_code==409
    move=dict(kind="transfer",text="转赠",quote="维斯卡把护符给了艾拉",item="护符",lot=lot,sender=a,recipient=b,source=source)
    claim=dict(kind="testimony",text="守卫偷了瓶子",quote="她说守卫偷了瓶子",people=[b],known_to=[a],source=source)
    plan=dict(kind="plan",text="明天也许去第十区",quote="明天也许去第十区",source=source)
    step,_,_=save(move,claim,plan)
    assert [len(x["items"]) for x in read(p,key,"party")["items"]]==[0,1,0]
    assert read(p,key,"status")["place"] is None
    assert read(p,key,"memory",target=b)["total"]==2
    last,=save(dict(move,quote="她再转赠诺克",sender=b,recipient=c))
    void=dict(kind="void",text="撤销赠送",reason="认错人",source=source,quote="纠错",corrects=step["id"])
    conflict=draft(void)
    assert conflict["reason"]=="laterTransfer" and not conflict["can_apply"]
    assert conflict["changes"]["holders"]==[dict(id=c,name="诺克",quantity=1)]
    assert conflict["changes"]["latest"]==last["id"] and decision(p,conflict).status_code==409
    assert [len(x["items"]) for x in read(p,key,"party")["items"]]==[0,0,1]
    save(dict(void,corrects=last["id"]))
    save(void)
    assert [len(x["items"]) for x in read(p,key,"party")["items"]]==[1,0,0]
    assert read(p,key,"memory",target=step["id"])["items"][0]["reversed"]
    assert not draft(dict(claim,kind="transfer",sender=a,recipient=c,lot=lot,item="护符",uncertainty="可能"))["can_apply"]


def test_two_facts_in_one_sentence_and_owner_edits(bridge):
    p=bridge
    key=grant(p,"memory")
    sid=p.play(p.c,"start")
    place=p.send(p.c,"place",label="店铺")["ids"][0]
    scene=p.send(p.c,"scene",target=place,label="相遇")["ids"][0]
    person=p.send(p.c,"person",label="艾拉")["ids"][0]
    def draft(*rows):
        return proposal(p,key,"recap",session_id=sid,memories=rows)
    a=dict(kind="fact",text="进入店铺",quote="艾拉走进店铺，订购衣服",source="external:note1",
           people=[person],location=place,scene=scene)
    b=dict(a,text="订购衣服")
    both=draft(a,b,a,dict(a,kind="guess",text="会买鞋"))
    assert both["changes"]["skipped"]==[2]
    assert decision(p,both,selected=[2]).status_code==422
    assert decision(p,both,selected=[0,1],revisions=[dict(index=1,text="订了一件衣服")]).json()=="partial"
    saved=ticket(p,key,both)
    assert saved["draft"]["memories"][1]["text"]=="订购衣服"
    assert saved["effect"]["events"][1]["text"]=="订了一件衣服"
    assert p.client.get(p.c,headers=p.h).json()["memories"][1]["text"]=="订了一件衣服"
    assert draft(a,b)["reason"]=="duplicate"
    for target in (person,scene,place,sid):
        assert read(p,key,"memory",target=target)["total"]==2
    first=saved["effect"]["events"][0]
    amended=draft(dict(a,corrects=first["id"],reason="改正细节",text="进店"))
    assert decision(p,amended).is_success
    assert read(p,key,"memory",target=first["id"])["items"][0]["superseded_by"]
    assert read(p,key,"memory",query="订了一件")["total"]==1
    p.play(p.c,"end",session_id=sid)
    assert decision(p,draft(dict(a,text="有人在门口"))).is_success
    assert read(p,key,"status")["latest"]["ended"]


def test_branch_compare_private_and_overlapping_excerpt(bridge):
    p=bridge
    mid,a,b=uid(),uid(),uid()
    put(p,mid,dict(title="港口",entries=[]))
    link(p,p.c,mid)
    sid=p.play(p.c,"start")
    common=[dict(role="assistant",text=t) for t in ("雨停了","门响了")]
    for key,delta in [(a,{}),(b,dict(parentId=a,branchAt=3))]:
        val=dict(moduleId=mid,title="海边",turns=[*common,dict(role="assistant",text=key),
                 dict(role="user",text="private-word",privateTo="visitor")],**delta)
        rev=p.client.get(LIB,headers=p.h).json()["revision"]
        assert p.client.put(LIB,headers=p.h,json=dict(kind="sessions",id=key,value=val,revision=rev)).is_success
    k=grant(p,"branches",branch=a,compare=b)
    lines=read(p,k,"compare")["items"]
    assert len(lines)==6 and sum(r["common"] for r in lines)==4 and "private-word" not in str(lines)
    for key in (a,b):
        version=next(x["version"] for x in lines if x["branch"]==key)
        approved(p,k,"excerpt",target=key,digest=version,first=1,last=3,session_id=sid)
    assert all(x["adopted"] for x in read(p,k,"compare")["items"])
    assert len(read(p,k,"compare")["history"])==2
    assert [n["body"] for n in read(p,k,"sessions")["items"] if n.get("body")]==["雨停了\n\n门响了\n\n"+a,b]


def test_card_review_and_stale_version(bridge, sheet_cleanup):
    from backend.tests.test_server_sheets import SHEET, _install
    p=bridge
    assert _install(p.client,p.h).is_success
    key=grant(p,"cards")
    assert any(r["id"]==SHEET["id"] for r in read(p,key,"cards")["items"])
    saved=approved(p,key,"card_create",target=SHEET["id"],label="艾拉",fields=[dict(field="level",value=2)])
    target=saved["effect"]["card_id"]
    assert not any(r["id"]==target for r in read(p,key,"cards")["items"])
    key=grant(p,"cards",references=[dict(kind="card",id=target)])
    def card():
        return next(x for x in read(p,key,"cards")["items"] if x["id"]==target)
    before=card()
    assert before["data"]["level"]==2
    args=dict(target=target,digest=before["digest"],fields=[dict(field="level",value=3)])
    approved(p,key,"card_update",**args)
    assert card()["data"]["level"]==3
    assert not proposal(p,key,"card_update",**args)["can_apply"]
    assert not read(p,key,"party")["items"]


def test_scene_groups_module_treasure_as_items(bridge):
    p = bridge
    mid, scene, item = uid(), uid(), uid()
    put(p, mid, dict(title="Dock", system="dnd", entries=[
        dict(id=scene, name="Meet", kind="场景", text="", links=[dict(to=item, label="赠礼")]),
        dict(id=item, name="Amulet", kind="宝藏与物品", text="gift"),
        dict(id=uid(), name="Elsewhere", kind="物品", text=""),
    ]))
    link(p, p.c, mid)
    result = read(p, grant(p), "scene", query="Meet")
    assert result["items"]["total"] == 1
    assert result["items"]["items"][0]["id"] == item


def test_combat_requires_separate_read_grant(bridge):
    from backend.tests._mcp import call_error
    p = bridge
    url = p.c.removesuffix("/hosting") + "/gm-screen/panels"
    assert p.client.post(url, headers=p.h, json=dict(kind="initiative",
        state=dict(round=3,paused=True,entries=[dict(name="Spy",hp=9,temp_hp=4,note="SECRET")]))).is_success
    assert p.client.post(url, headers=p.h, json=dict(kind="scratch",title="SECRET")).is_success
    key = grant(p, mode="read")
    call_error(p.m,key,"personal_read",dict(campaign_id=p.cid,section="combat"))
    key = grant(p, "combat", mode="read")
    result = read(p,key,"combat")
    assert "SECRET" not in str(result)
    row, = result["items"]
    assert row["status"] == "paused" and row["round"] == 3
    assert row["fighter"]["hp"] == 9 and row["fighter"]["temp_hp"] == 4
