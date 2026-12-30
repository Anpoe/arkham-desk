"""Owner-reviewed business changes, with before/after values in the immutable request history."""
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ...models import Bookmark, CampaignResource, Favorite, WikiPage
from .. import tag_service
from ...models.hosting import (
    HostAppearance, HostDetail, HostMeeting, HostObject, HostOrigin, HostPreparationNote,
    HostReceipt, HostRecord, HostSession, HostState,
)
from ...routers.campaigns import origins, wiki
from ...routers.campaigns import _wiki_helpers as links
from ...routers.campaigns._schemas import WikiPageCreate, WikiPageUpdate
from .connection import requests
from .scene_query import rule_rows, scoped_books, source_rows, stamp, wiki_rows
from .preparation_sources import catalog


def require(value, message="Reload the target and compare versions"):
    if not value:
        raise HTTPException(409, message)
    return value


def effects(db, owner, cid):
    for r in requests(db, owner, cid):
        if r.result["status"] in ("applied", "partial"):
            yield r.request_id, r.result.get("effect", {})


def citations(db, owner, cid):
    hidden = set()
    for rid, effect in effects(db, owner, cid):
        if effect.get("replaces"):
            hidden.add(effect["replaces"])
        if effect.get("citation") and rid not in hidden:
            yield dict(effect["citation"], id=rid)


def citation_view(db,user,cid,objects,scope=None):
    """Keep the approved quote even if its source is gone. Never silently follow a new version."""
    from .references import select
    refs=db.info.get("personal_refs",[]) if scope and scope[5] else []
    cache={}
    books=None
    assets=None
    for row in citations(db,user.id,cid):
        kind,key=row["resource_kind"],row["resource"]
        identity=kind,key,row.get("module")
        if scope and kind=="rule" and "rules" not in scope[6]:
            continue
        if identity not in cache:
            digest=None
            if kind in ("card","map"):
                if scope:
                    source=next((v for v in refs if v["kind"]==kind and v["id"]==key),None)
                    if not source:
                        continue
                else:
                    try:
                        source=select(db,user,kind,key)
                    except HTTPException:
                        source=None
                if source:
                    digest=source.get("digest",stamp(source))
            elif kind=="book":
                if books is None:
                    books={r["id"]:r["digest"] for r in scoped_books(db,user,cid,refs,[])}
                digest=books.get(key)
            elif kind=="gallery":
                if assets is None:
                    assets={(r["module"],r["id"]):stamp(r) for r in source_rows(db,user.id,cid,[])
                            if r["kind"]=="asset" and r["reference"]["kind"]=="gallery"}
                digest=assets.get((row.get("module"),key))
            elif kind=="rule":
                value=next(rule_rows(db,user,target=key),None)
                if value:
                    digest=value["digest"]
            cache[identity]=digest
        digest=cache[identity]
        target=objects.get(row["target"])
        yield dict(row,target_name=target.label if target else None,
                   source_status="unavailable" if not digest else "current" if row["digest"]==digest else "changed")


def cast_changes(db, cid, scene, before, people):
    return [dict(person=k, scene=scene, name=db.get(HostObject,(cid,k)).label,
                 new=k not in before["people"], added=k not in before["links"],
                 revision=db.get(HostAppearance,(cid,scene,k)).revision) for k in people]


def undo_plan(db, owner, cid, rid, key=None):
    old = require(requests(db,owner,cid).filter_by(request_id=rid).first())
    require(not key or old.result["key"]==key)
    items = require(old.result.get("effect",{}).get("cast"))
    require(not old.result.get("reversed") and not any(e.get("undid")==rid for _,e in effects(db,owner,cid)), "Already reversed")
    plan = []
    for x in items:
        person, scene = x["person"], x["scene"]
        link = db.get(HostAppearance,(cid,scene,person))
        obj = db.get(HostObject,(cid,person))
        remove = bool(x["added"] and link and link.revision==x["revision"])
        referenced = (
            db.query(HostAppearance).filter_by(campaign_id=cid,person=person).count()>int(remove)
            or db.query(HostMeeting).filter_by(campaign_id=cid,person=person).first() is not None
            or db.query(HostPreparationNote).filter_by(campaign_id=cid,target=person).first() is not None
            or db.query(HostRecord).join(HostSession,HostSession.id==HostRecord.session_id).filter(
                HostSession.campaign_id==cid, HostRecord.body.contains(person)).first() is not None
            or any(c["target"]==person for c in citations(db,owner,cid))
            or any(person in event.get("people",[])+event.get("known_to",[]) for _,e in effects(db,owner,cid)
                   for event in e.get("events",[])))
        delete = bool(remove and x["new"] and obj and obj.revision==1 and not referenced)
        plan.append(dict(**x, remove_link=remove, remove_person=delete,
                         retained=bool((x["new"] and not delete) or (x["added"] and not remove))))
    return plan


def undo(db, owner, cid, rid, key=None):
    plan = undo_plan(db,owner,cid,rid,key)
    for x in plan:
        k = x["person"]
        if x["remove_link"]:
            db.delete(db.get(HostAppearance,(cid,x["scene"],k)))
        if x["remove_person"]:
            detail = db.get(HostDetail,(cid,k))
            if detail:
                db.delete(detail)
            db.flush()
            db.delete(db.get(HostObject,(cid,k)))
    return dict(undid=rid, items=plan)


def wiki_preview(db, user, p):
    cid = p.campaign_id
    before = None
    if p.action=="wiki_update":
        before = require(next((r for r in wiki_rows(db,user,cid) if r["id"]==p.target),None))
        require(before["digest"]==p.digest)
        require(not p.label or p.label==before["name"], "Edit the body only. Rename in Wiki.")
    else:
        require(p.label.strip() and not p.target, "Specify a new page title")
    extra = []
    title = before["name"] if before else links.check_page_title(p.label)
    for link in links.parse_page_links(p.body):
        if not link.page_id and links.slugify(link.title)!=links.slugify(title) and not links.resolve_link_target(db,cid,link):
            extra.append(links.clean_title(link.title) or "Untitled")
    return dict(before=before["body"] if before else "", name=title, stubs=sorted(set(extra)))


def write_wiki(db,user,p):
    impact = wiki_preview(db,user,p)
    require(not impact["stubs"] or p.allow_stubs, "Unapproved linked pages")
    cid = p.campaign_id
    previous = {x.id for x in db.query(WikiPage).filter_by(campaign_id=cid)}
    # Existing route commits finish this savepoint only. The decision and page IDs
    # become visible together with the outer commit.
    with Session(bind=db.connection(),join_transaction_mode="create_savepoint") as tx:
        if p.action=="wiki_create":
            page = wiki.create_page(cid,WikiPageCreate(title=p.label,body=p.body,visibility="gm"),user,tx)
            key = page["id"]
        else:
            wiki.update_page(cid,p.target,WikiPageUpdate(body=p.body),user,tx)
            key = p.target
    db.expire_all()
    extra = [dict(id=x.id,title=x.title) for x in db.query(WikiPage).filter_by(campaign_id=cid)
             if x.id not in previous and x.id!=key]
    require(sorted(x["title"] for x in extra)==impact["stubs"], "Linked page list changed")
    return dict(page_id=key, created_links=extra, before=impact["before"], after=p.body)


def resource(db, user, p, scope):
    refs = db.info.get("personal_refs",[]) if scope[5] else []
    cid = p.campaign_id
    if p.resource_kind=="book":
        return require(next((x for x in scoped_books(db,user,cid,refs,[],only=p.resource) if x["id"]==p.resource
                             and 1<=p.page<=(x["pages"] or 1)),None))
    if p.resource_kind=="rule":
        require("rules" in scope[6] and p.resource)
        row = require(next(rule_rows(db,user,target=p.resource),None))
        return {k:v for k,v in row.items() if k!="data"}
    if p.resource_kind=="gallery":
        row = require(next((x for x in source_rows(db,user.id,cid,[]) if x["kind"]=="asset"
                            and x["id"]==p.resource and x["module"]==p.plan and x["reference"]["kind"]=="gallery"),None))
        return dict(name=row["name"],id=row["id"],module=row["module"],digest=stamp(row))
    require(p.resource_kind in ("card","map"))
    row = require(next((x for x in refs if x["id"]==p.resource and x["kind"]==p.resource_kind),None))
    return dict(name=row["title"],id=row["id"],digest=row.get("digest",stamp(row)))


def impact(db,user,p,scope,operation):
    cid = p.campaign_id
    objects, candidates = catalog(db,user.id,cid)
    a = p.action
    if a in ("rebind","unlink_source"):
        obj=require(objects.get(p.target))
        old=obj.source
        if a=="unlink_source":
            require(old and not p.source)
            return dict(name=obj.label,before=old.module_id+" / "+old.entry_id,after=obj.label)
        require(p.source)
        source=next((c for c in candidates if c.kind==obj.kind and
                     c.source.model_dump()==p.source.model_dump()),None)
        require(source and not source.object_id and (p.confirmed or not source.ambiguous))
        require(not db.query(HostDetail).filter_by(campaign_id=cid,module_id=p.source.module_id,
                entry_id=p.source.entry_id).first())
        return dict(name=obj.label,before=old.module_id+" / "+old.entry_id if old else obj.label,
                    after=source.module_title+" / "+source.label+" · "+source.source.entry_id[-6:],
                    baseline=source.attitude)
    if a=="relink_book":
        row=require(db.get(HostOrigin,(cid,"book",p.target)))
        require(row.active and row.digest!=p.digest)
        link=require(db.query(CampaignResource).filter_by(
            campaign_id=cid,resource_type="book",resource_id=p.target).first())
        require(link.visibility=="gm" and not link.shares)
        require(any(x["kind"]=="book" and x["id"]==p.target and x["digest"]==p.digest
                    for x in db.info.get("personal_refs",[])))
        book=origins.resolve(db,user,"book",p.target,p.page)
        require(book.digest==p.digest)
        return dict(name=book.title,before=row.digest,page=p.page,after=p.digest,previous_page=row.page)
    if a in ("tag","untag"):
        require(p.resource_kind in ("map","book"))
        src=resource(db,user,p,scope)
        tag=p.label.strip()
        require(tag and len(tag)<=100 and not tag_service.validate_tag_value(tag))
        tags=tag_service.display_tags_for_resource(db,p.resource_kind,p.resource)
        keep=[t for t in tags if tag_service.normalize_internal(t)!=tag_service.normalize_internal(tag)]
        require((len(tags)==len(keep))==(a=="tag"))
        return dict(name=src["name"],resource=p.resource,tags_before=tags,tags_after=keep+([tag] if a=="tag" else []))
    if a in ("wiki_create","wiki_update"):
        return wiki_preview(db,user,p)
    if a=="undo_cast":
        return dict(undo=undo_plan(db,user.id,cid,p.target,user.api_key_id or db.info.get("review_key")))
    if a in ("purpose","remove"):
        link = require(db.get(HostAppearance,(cid,p.target,p.person)))
        return dict(name=objects[p.target].label,person=objects[p.person].label,before=link.purpose,revision=link.revision)
    if a=="attitude":
        obj = require(objects.get(p.target))
        require(obj.kind=="person")
        return dict(name=obj.label,before=obj.attitude,baseline=obj.original_attitude)
    if a=="revise_note":
        n = require(db.get(HostPreparationNote,p.resource))
        require(n.campaign_id==cid and (not p.target or
                p.target in objects and objects[p.target].kind in ("place","scene")))
        return dict(name=objects[p.target].label if p.target else "",before=n.body,from_target=n.target)
    if a=="complete":
        n = require(db.get(HostRecord,p.target))
        require(n.kind=="task" and not n.completed_in and db.get(HostSession,n.session_id).campaign_id==cid)
        require(p.session_id and db.query(HostSession).filter_by(campaign_id=cid,id=p.session_id,open_slot=1).first())
        return dict(name=n.body)
    if a=="detach":
        require(p.resource_kind in ("book","module"))
        row = require(db.get(HostOrigin,(cid,p.resource_kind,p.target)))
        require(row.active)
        if row.kind=="module":
            current = origins.resolve(db,user,row.kind,row.source_id,row.page)
            require(current.digest==p.digest)
            return dict(name=current.title, page=row.page)
        require(row.digest==p.digest)
        return dict(name=row.source_id,page=row.page,digest=row.digest)
    if a in ("cite","uncite","repair"):
        old = None
        if a!="cite":
            old = require(next((r for r in citations(db,user.id,cid) if r["id"]==p.target),None))
            if old["resource_kind"]=="rule":
                require("rules" in scope[6])
            if a=="uncite":
                return dict(before=old)
        target = old["target"] if old else p.target
        obj = require(objects.get(target))
        src = resource(db,user,p,scope)
        require(not p.digest or p.digest==src["digest"])
        after = dict(target=target,resource=p.resource,resource_kind=p.resource_kind,name=src["name"],
                     page=p.page,digest=src["digest"],purpose=p.label,quote=p.body,module=src.get("module"))
        require(not any(all(r.get(k)==v for k,v in after.items()) for r in citations(db,user.id,cid)))
        return dict(name=obj.label,before=old,citation=after)
    if a in ("favorite","unfavorite","bookmark","unbookmark"):
        require(p.resource_kind in ("map","book"))
        src = resource(db,user,p,scope)
        if a.endswith("bookmark"):
            require(p.resource_kind=="book")
            if a=="unbookmark":
                bm = require(db.query(Bookmark).filter_by(id=p.target,user_id=user.id,book_id=p.resource).first())
                return dict(name=src["name"],page=bm.page_number,before=bm.label)
            require(not db.query(Bookmark).filter_by(user_id=user.id,book_id=p.resource,
                page_number=p.page,label=p.label,notes=p.body).first(),"Bookmark exists")
        else:
            favorite=db.query(Favorite).filter_by(user_id=user.id,item_type=p.resource_kind,item_id=p.resource).first()
            require((favorite is None)==(a=="favorite"),"Favorite already in requested state")
        return dict(name=src["name"],page=p.page,resource=p.resource)
    if a in ("edit_entries","chapter"):
        from .original_edits import prepare
        return prepare(db,user,p,operation)[0]
    raise HTTPException(422,"Unknown change")


def execute(db,user,p,scope,operation):
    info = impact(db,user,p,scope,operation)
    cid = p.campaign_id
    a = p.action
    if a in ("rebind","unlink_source"):
        obj=db.get(HostObject,(cid,p.target))
        detail=db.get(HostDetail,(cid,p.target))
        if not detail:
            detail=HostDetail(campaign_id=cid,id=p.target)
            db.add(detail)
        obj.revision+=1
        if not p.source:
            obj.label=info["name"]
        detail.module_id=p.source.module_id if p.source else None
        detail.entry_id=p.source.entry_id if p.source else None
        detail.digest=p.source.digest if p.source else None
        if detail.override:
            detail.baseline=info.get("baseline")
        return dict(**info,target=obj.id)
    if a=="relink_book":
        row=db.get(HostOrigin,(cid,"book",p.target))
        row.digest=p.digest
        row.page=p.page
        return info
    if a in ("tag","untag"):
        tag_service.set_resource_tags(db,p.resource_kind,p.resource,info["tags_after"])
        db.flush()
        info["tags_after"]=tag_service.display_tags_for_resource(db,p.resource_kind,p.resource)
        return info
    if a=="undo_cast":
        return undo(db,user.id,cid,p.target,db.info.get("review_key"))
    if a.startswith("wiki_"):
        return write_wiki(db,user,p)
    if a=="purpose":
        link = db.get(HostAppearance,(cid,p.target,p.person))
        link.purpose=p.body
        link.revision=p.revision+1
        return dict(**info,after=p.body)
    if a=="detach" and p.resource_kind=="book":
        # Keep resource sharing and original files independent of this source relation.
        db.get(HostOrigin,(cid,"book",p.target)).active=False
        return dict(**info,detached=p.target)
    if a in ("cite","uncite","repair"):
        return dict(**info,replaces=p.target if a!="cite" else None)
    if a in ("favorite","unfavorite"):
        key = dict(user_id=user.id,item_type=p.resource_kind,item_id=p.resource)
        fav = db.query(Favorite).filter_by(**key).first()
        if a=="favorite" and not fav:
            db.add(Favorite(**key))
        elif a=="unfavorite" and fav:
            db.delete(fav)
        return dict(**info,favorite=a=="favorite")
    if a=="bookmark":
        key = str(uuid4())
        db.add(Bookmark(id=key,user_id=user.id,book_id=p.resource,page_number=p.page,label=p.label,notes=p.body))
        return dict(**info,bookmark=key)
    if a=="unbookmark":
        db.delete(db.get(Bookmark,p.target))
        return dict(**info,removed=p.target)
    if a in ("edit_entries","chapter"):
        from .original_edits import save
        return save(db,user,p,operation)
    raise HTTPException(422,"Unknown action")
