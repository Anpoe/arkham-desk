"""Permission, reference and multi-store checks against isolated fixtures."""
import pytest
from sqlalchemy import text

from backend.config import SessionLocal
from backend.models import GenericMap
from backend.services.library_fs.constants import LibraryFSError
from backend.services.library_fs.paths import library_root
from backend.services.library_fs.protection import protect
from backend.tests.conftest import make_game_system,make_book,make_map
from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_personal_mcp import bridge as bridge
from backend.tests.test_campaign_protocol import grant
from backend.tests.test_stage import put,link
from backend.tests.test_review_actions import read,proposal,decision,approved
from backend.tests.test_compendium import pack_root as pack_root,system as system,srd as srd,_clean as packs_cleanup,_link
from backend.tests._mcp import call_error


def original(folder,filename):
    key=f"{folder}/{uid()}/{filename}"
    p=library_root()/key
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_bytes(b"synthetic")
    return dict(filename=filename,relative_path=key,filepath=str(p))


def test_page_links_tags_and_repair(bridge):
    p=bridge
    place=p.send(p.c,"place",label="Port")["ids"][0]
    book=make_book(make_game_system().id,**original("books","one.pdf"),page_count=3,tags=["Keep"])
    with SessionLocal() as db:
        for page,content in [(1,"Introduction"),(2,"The dock")]:
            db.execute(text("INSERT INTO book_pages(book_id,page_number,content) VALUES (:b,:n,:c)"),
                       dict(b=book.id,n=page,c=content))
        db.commit()
    def access():
        key=grant(p,"organize","sources","tags",references=[dict(kind="book",id=book.id)])
        return key,read(p,key,"references")["items"][0]["digest"]
    key,digest=access()
    approved(p,key,"book",target=book.id,digest=digest,page=2)
    hit=read(p,key,"search",query="dock",kind="page")
    assert hit["items"][0]["page"]==2 and any(g.get("text_pages")==2 for g in hit["uncovered"])
    assert read(p,key,"detail",target=hit["items"][0]["locator"])["items"][0]["body"]=="The dock"
    assert read(p,key,"page",target=book.id,page=1)["items"][0]["body"]=="Introduction"
    segment=read(p,key,"page",target=book.id,page=1,last_page=3)
    assert segment["returned"]==2 and segment["missing_pages"]==[3] and not segment["complete"]
    call_error(p.m,key,"personal_read",dict(campaign_id=p.cid,section="page",target=book.id,page=3))
    src=dict(resource=book.id,resource_kind="book")
    assert not proposal(p,key,"cite",target=place,page=4,**src)["can_apply"]
    first=approved(p,key,"cite",target=place,page=2,body="The dock",**src)
    mark=approved(p,key,"bookmark",page=2,label="Clue",**src)["effect"]["bookmark"]
    approved(p,key,"favorite",**src)
    assert read(p,key,"search",kind="favorite")["total"]==1
    approved(p,key,"unfavorite",**src)
    approved(p,key,"unbookmark",target=mark,**src)
    assert read(p,key,"search",kind="bookmark")["total"]==0
    assert approved(p,key,"tag",label="Night",**src)["effect"]["tags_after"]==["Keep","Night"]
    assert approved(p,key,"untag",label="night",**src)["effect"]["tags_after"]==["Keep"]
    (library_root()/book.relative_path).write_bytes(b"second edition")
    call_error(p.m,key,"personal_read",{})
    key,updated=access()
    assert digest!=updated
    assert any(x["reason"]=="edition_changed" for x in read(p,key,"scene",query="Port")["uncovered"])
    approved(p,key,"relink_book",target=book.id,page=1,digest=updated)
    old=read(p,key,"search",kind="citation")["items"][0]
    assert old["source_status"]=="changed"
    fix=approved(p,key,"repair",target=first["request_id"],page=1,**src)
    assert fix["effect"]["before"]["quote"]=="The dock"
    assert fix["effect"]["citation"]["digest"]==updated
    assert read(p,key,"search",kind="citation")["items"][0]["source_status"]=="current"
    approved(p,key,"detach",target=book.id,resource_kind="book",digest=updated)
    assert not read(p,grant(p,"sources"),"search",kind="book")["items"]


def test_shared_map_and_gallery_uses(bridge):
    p=bridge
    place=p.send(p.c,"place",label="Port")["ids"][0]
    a,b=[p.send(p.c,"scene",target=place,label=s)["ids"][0] for s in ("Day","Night")]
    image=make_map(**original("maps","pier.png"))
    key=grant(p,"sources",references=[dict(kind="map",id=image.id)])
    mid,portrait=uid(),uid()
    put(p,mid,dict(title="Source",assets=[dict(id=portrait,title="Keeper",kind="gallery")]))
    link(p,p.c,mid)
    for resource in (dict(resource_kind="map",resource=image.id),
                     dict(resource_kind="gallery",resource=portrait,plan=mid)):
        x,y=[approved(p,key,"cite",target=t,**resource) for t in (a,b)]
        approved(p,key,"uncite",target=x["request_id"])
        uses=p.client.get(p.c,headers=p.h).json()["citations"]
        assert any(r["id"]==y["request_id"] and r["target"]==b for r in uses)
        assert all(r["target"]!=a for r in uses)
    with SessionLocal() as db,pytest.raises(LibraryFSError):
        protect(db,GenericMap,[image.id])
    assert not read(p,grant(p,"sources"),"search",query=image.id,kind="citation")["items"]


def test_rule_permission_and_unlink(bridge,srd,packs_cleanup):
    p=bridge
    key=grant(p,"sources","rules")
    item=read(p,key,"rules",query="fireball")["items"][0]
    assert read(p,key,"detail",target=item["locator"])["items"][0]["name"]==item["name"]
    loc=p.send(p.c,"place",label="Port")["ids"][0]
    approved(p,key,"cite",target=loc,resource_kind="rule",resource=item["id"],digest=item["digest"])
    assert read(p,key,"search",kind="citation")["total"]==1
    restricted=grant(p,"sources")
    assert read(p,restricted,"search",kind="citation")["total"]==0
    call_error(p.m,restricted,"personal_read",dict(campaign_id=p.cid,section="detail",target=item["locator"]))
    assert _link(p.client,p.h,srd.id,pack_ids=[],sheet_ids=[]).is_success
    assert not read(p,key,"rules",query="fireball")["items"]
    assert read(p,key,"search",kind="citation")["items"][0]["source_status"]=="unavailable"


def test_pack_and_sheet_priority_from_owner_to_mcp(bridge,system,pack_root,packs_cleanup):
    from backend.tests.test_compendium import _sync,_install_sheet,SHEET
    p=bridge
    for sid in (SHEET["id"],"other-sheet"):
        _install_sheet(p.client,p.h,dict(SHEET,id=sid))
    _sync(pack_root,"demo-srd","extra")
    key=grant(p,"rules")
    for order in (["extra","demo-srd"],["demo-srd","extra"]):
        sheets=sorted([SHEET["id"],"other-sheet"],reverse=order[0]=="extra")
        view=_link(p.client,p.h,system.id,pack_ids=order,sheet_ids=sheets).json()
        assert [x["schema_id"] for x in view["sheets"]]==sheets
        assert [x["pack_id"] for x in view["packs"]]==order
        rows=read(p,key,"rules",query="fireball")["items"]
        assert [x["pack_id"] for x in rows]==order
        assert all("secret" not in x["data"] for x in rows)


def test_chapter_atomic_and_nullable_links(bridge,monkeypatch):
    from backend.services.campaigns import original_edits
    p=bridge
    key=grant(p,"original")
    ids=[]
    for title in ("North","South"):
        mid,eid=uid(),uid()
        put(p,mid,dict(title=title,entries=[dict(id=eid,name=title,kind="地点",links=None)]))
        link(p,p.c,mid)
        ids.append((mid,eid))
    modules=read(p,key,"search",kind="module")["items"]
    versions={r["id"]:read(p,key,"detail",target=r["locator"])["items"][0]["digest"] for r in modules}
    edits=[dict(module_id=mid,entry_id=eid,digest=versions[mid],name="New"+str(i),links=[],when="evening",x=1,y=2)
           for i,(mid,eid) in enumerate(ids)]
    row=proposal(p,key,"edit_entries",edits=edits)
    save=original_edits.record
    def fail_second(store,owner,mid,*args):
        if mid==ids[1][0]:
            raise ValueError("Interrupted")
        return save(store,owner,mid,*args)
    with monkeypatch.context() as m:
        m.setattr(original_edits,"record",fail_second)
        assert decision(p,row).status_code==409
    assert {r["entry"]["name"] for r in read(p,key,"sources")["items"]}=={"North","South"}
    assert decision(p,row).is_success
    assert {r["entry"]["name"] for r in read(p,key,"sources")["items"]}=={"New0","New1"}
    chapter=approved(p,key,"chapter",label="After",edits=[
        dict(module_id="new",digest="",kind="场景",name="Arrival")])
    assert len(chapter["effect"]["versions"])==1
    assert len(read(p,key,"search",kind="module")["items"])==2
