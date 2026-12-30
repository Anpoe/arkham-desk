"""A dedicated, expiring capability. Only the signed-in owner can approve a draft."""

from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import sqlite3
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...models import ApiKey, Character
from ...models.base import utc_iso
from ...models.hosting import HostSession, HostState, HostAppearance, HostReceipt
from ...services.campaigns.connection import Capability, Mode, Proposal, binding, parse, requests, resolve, enabled_owners
from ...services.campaigns.hosting import account, generation, lock_writes, target
from ...services.campaigns.preparation import update, create_object, name_key
from ...services.campaigns import references, review, memory
from ...services.campaigns.connection import ACTION_SCOPE, actions
from ...services.library_fs.constants import LibraryFSError
from ...services.campaigns.preparation_sources import catalog
from ...services.campaigns.preparation_types import PrepAction, SourceKey
from ..api_keys._helpers import issue_secret
from ..characters.core import CharacterUpdate, update_character
from . import hosting, origins, play
from .field_log import FieldChange

router = APIRouter(prefix="/{campaign_id}/hosting/connections")
only = api_keys.EXCLUDED


class Reference(BaseModel):
    kind: str = Field(pattern="^(card|map|module|book)$")
    id: str = Field(max_length=128)


@router.get("/references", openapi_extra=only)
def options(campaign_id: str, response: Response, user: CurrentUser = Depends(get_current_user),
            db: Session = Depends(get_db)) -> list[dict]:
    response.headers["Cache-Control"] = "no-store"
    check(db,user,campaign_id)
    return references.choices(db,user)


class Grant(BaseModel):
    compare: str | None = Field(None,min_length=1,max_length=128)
    capabilities: list[Capability] = Field(default_factory=list, max_length=14)
    references: list[Reference] = Field(default_factory=list,max_length=12)
    model_config = ConfigDict(extra="forbid")
    actor: str
    generation: str
    mode: Mode
    branch: str | None = Field(default=None, min_length=1, max_length=128)


class Revision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    index: int = Field(ge=0,le=29)
    text: str = Field(min_length=1,max_length=400)


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    proof: str
    approve: bool
    selected: list[int] | None = Field(None,max_length=100)
    revisions: list[Revision] = Field(default_factory=list,max_length=30)
    correction: str | None = Field(None,max_length=12000)


def check(db, user, cid):
    lock_writes(db)
    owner = account(db, user, True).id
    return target(db, owner, cid, True)


def preview(db, actor, item):
    p = Proposal.model_validate(item.result["draft"])
    objects, candidates = catalog(db, actor.id, item.campaign_id)
    names = []
    if p.session_id:
        s = db.get(HostSession, p.session_id)
        if not s or s.campaign_id != item.campaign_id:
            raise HTTPException(409, "Session unavailable")
        names.append(f"#{s.number}")
    if p.action == "join":
        card = db.query(Character).filter_by(id=p.target, user_id=actor.id).first()
        if not card:
            raise HTTPException(409, "Character unavailable")
        names.append(card.name + " · " + str(card.campaign_id or "—")[-6:])
    elif p.action in ("module", "book"):
        source = origins.resolve(db, actor, p.action, p.target, p.page)
        if source.digest != p.digest:
            raise HTTPException(409, "Check source")
        names.append(source.title)
    elif p.target:
        if p.target not in objects:
            raise HTTPException(409, "Target unavailable")
        names.append(objects[p.target].label)
    impacts=[]
    taken={name_key(x.kind,x.label) for x in [*objects.values(),*candidates]}
    seen=set()
    for choice in [p, *p.selections]:
        identity=None
        label=""
        if getattr(choice, "original", "").strip():
            label=choice.original.strip()
            name=name_key("person",label)
            review.require(name not in taken)
            taken.add(name)
        if getattr(choice, "person", None):
            if choice.person not in objects:
                raise HTTPException(409, "Character unavailable")
            identity=choice.person
            label=objects[identity].label+" · "+identity[-6:]
        if choice.source:
            candidate = next((x for x in candidates if x.source == SourceKey(**choice.source.model_dump())), None)
            if not candidate:
                raise HTTPException(409, "Source unavailable")
            if p.action in ("cast","person"):
                review.require(candidate.kind=="person" and (not candidate.ambiguous or choice.confirmed))
            identity=candidate.object_id
            label=" / ".join(filter(None,[candidate.module_title,candidate.label,candidate.identity,choice.source.entry_id[-6:]]))
            if choice is p:
                names.append(label)
        if choice is not p:
            if identity:
                review.require(identity in objects and objects[identity].kind=="person"
                               and objects[identity].status!="unavailable")
            ref=identity or ((choice.source.module_id,choice.source.entry_id) if choice.source else label)
            review.require(ref not in seen)
            seen.add(ref)
            link=db.get(HostAppearance,(item.campaign_id,p.target,identity)) if identity else None
            impacts.append(dict(label=label,origin="original" if choice.original.strip() else "source" if choice.source else "local",
                                effect="present" if link else "reuse" if identity else "new",
                                purpose=link.purpose if link else choice.purpose))
    return names,impacts


def inspect(db, actor, item, campaign):
    r = item.result
    active = True
    names = []
    refs=[]
    impacts=[]
    changes={}
    reason="unavailable"
    try:
        _, scope, _, state = resolve(db, actor.id, r["key"], item.campaign_id, review=True)
        p = Proposal.model_validate(r["draft"])
        active = scope[3] == "review" and state.revision == p.revision
        reason = "draftOnly" if scope[3]!="review" else "changed"
        db.info["review_key"]=r["key"]
        if r["status"] == "pending":
            if p.action in ACTION_SCOPE and p.action!="create":
                if p.action not in actions(scope) and scope[3]!="draft":
                    raise HTTPException(403,"Outside grant")
                if ACTION_SCOPE[p.action] in ("memory","cards","branches"):
                    changes=memory.plan(db,actor,p,scope,r["operation"])
                else:
                    changes=review.impact(db,actor,p,scope,r["operation"])
                if changes.get("stubs") and not p.allow_stubs:
                    active=False
                    reason="extraPages"
                if p.action=="recap" and not changes["events"]:
                    active=False
                    reason="duplicate"
            else:
                names,impacts = preview(db, actor, item)
            if scope[5]:
                refs=[x["title"]+" · "+x["id"][-6:] for x in db.info["personal_refs"]]
    except HTTPException as exc:
        active=False
        if isinstance(exc.detail,dict) and exc.detail.get("reason") in ("laterTransfer","alreadySettled"):
            reason=exc.detail["reason"]
            changes=exc.detail
    except (ValueError,LibraryFSError,sqlite3.Error,TypeError,KeyError,AttributeError,IndexError):
        active = False
    proof = sha256(json.dumps([r, campaign.name, names, impacts, refs, changes], sort_keys=True).encode()).hexdigest()
    return dict(draft=r["draft"], status=r["status"], connection=r["key"], names=names, impacts=impacts, refs=refs,
                changes=changes,reason=None if active else reason,proof=proof, can_apply=active and r["status"] == "pending")


@router.get("", openapi_extra=only)
def panel(campaign_id: str, response: Response, user: CurrentUser = Depends(get_current_user),
          db: Session = Depends(get_db)) -> dict:
    response.headers["Cache-Control"] = "no-store"
    campaign = check(db, user, campaign_id)
    keys = []
    for key in db.query(ApiKey).filter_by(user_id=user.id):
        scope = parse(key.permissions)
        if scope and scope[2] == campaign_id and scope[1] == generation(db):
            keys.append(dict(id=key.id, mode=scope[3], branch=scope[4], compare=scope[7], capabilities=scope[6], expires=utc_iso(key.expires_at)))
    state=db.get(HostState,campaign_id)
    return dict(enabled=user.id in enabled_owners and api_keys.keys_enabled(), keys=keys,
                revision=state.revision if state else 0,
                actor=user.id, generation=generation(db), name=campaign.name,
                citations=list(review.citation_view(db,user,campaign_id,catalog(db,user.id,campaign_id)[0])),
                results=[dict(request_id=item.request_id, status=item.result["status"],created=utc_iso(item.created),
                              effect=item.result.get("effect"), selected=item.result.get("selected"), reversed=item.result.get("reversed"),
                              correction=item.result.get("correction"),target=item.result["draft"].get("target"),
                              excerpt=(item.result["draft"].get("body") or item.result["draft"].get("label") or "")[:180],
                              action=item.result["draft"]["action"]) for item in requests(db,user.id,campaign_id)
                         if item.result["status"] != "pending"][:30],
                drafts=[inspect(db, user, item, campaign) for item in requests(db, user.id, campaign_id)
                        if item.result["status"] == "pending"])


@router.post("", openapi_extra=only)
def grant(campaign_id: str, body: Grant, response: Response, request: Request,
          user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    response.headers["Cache-Control"] = "no-store"
    campaign = check(db, user, campaign_id)
    from ..mcp.personal import local
    if not local(request):
        raise HTTPException(403, "Use the local application")
    if not (user.id in enabled_owners and api_keys.keys_enabled()) or (
        body.actor != user.id or generation(db) != body.generation
    ):
        raise HTTPException(409, "Check local MCP and account")
    if not db.get(HostState, campaign_id):
        raise HTTPException(409, "Prepare campaign first")
    if body.compare and (not body.branch or "branches" not in body.capabilities or body.compare==body.branch):
        raise HTTPException(422,"Choose two different branches")
    if body.branch:
        from .episodes import load

        view, _ = load(db, user, campaign_id, response)
        if not {x for x in (body.branch,body.compare) if x}<={b.id for b in view.branches}:
            raise HTTPException(409, "Branch unavailable")
    if "wiki_only" in body.capabilities and len(body.capabilities)!=1:
        raise HTTPException(422, "Choose Wiki only or enable individual capabilities")
    refs=[references.pin(references.select(db,user,x.kind,x.id)) for x in body.references]
    if len({tuple(x) for x in refs})!=len(refs):
        raise HTTPException(422,"Duplicate references")
    key = ApiKey(user_id=user.id, name="MCP · " + campaign.name[:70],
                 permissions=binding(user.id, body.generation, campaign_id, body.mode, body.branch,refs,body.capabilities,body.compare),
                 expires_at=datetime.now(timezone.utc) + timedelta(hours=8))
    secret = issue_secret(key)
    db.add(key)
    db.flush()
    answer = dict(key=secret, id=key.id)
    db.commit()
    return answer


@router.delete("/{key_id}", openapi_extra=only)
def revoke(campaign_id: str, key_id: str, user: CurrentUser = Depends(get_current_user),
           db: Session = Depends(get_db)) -> bool:
    lock_writes(db)
    account(db, user)
    key = db.query(ApiKey).filter_by(user_id=user.id, id=key_id).first()
    scope = parse(key.permissions) if key else None
    if not scope or scope[2] != campaign_id:
        raise HTTPException(404, "Connection unavailable")
    db.delete(key)
    db.commit()
    return True


def apply(db, actor, cid, p, operation, scope):
    intent = dict(actor=actor.id, generation=generation(db), request_id=operation)
    if p.action == "create":
        hosting.create_personal(hosting.NewCampaign(**intent, campaign={"name": p.label}), actor, db)
    elif ACTION_SCOPE.get(p.action) in ("memory","branches","cards"):
        return memory.apply(db,actor,p,scope,operation)
    elif p.action == "join":
        update_character(p.target, CharacterUpdate(join_campaign_id=cid), actor, db)
    elif p.action in ("book", "module"):
        origins.attach(cid, origins.LinkInput(**intent, kind=p.action, source_id=p.target,
                       digest=p.digest, page=p.page, expected_page=0), actor, db)
    elif p.action=="detach" and p.resource_kind=="module":
        origins.attach(cid,origins.LinkInput(**intent,kind="module",source_id=p.target,
                       page=1,digest=p.digest,expected_page=1,detach_revision=p.revision),actor,db)
    elif p.action in ("place", "scene", "cast", "person", "prepare_note", "arrive", "focus", "meet",
                      "remove","attitude","revise_note"):
        if p.action=="cast":
            before=dict(people=set(catalog(db,actor.id,cid)[0]),
                        links={a.person for a in db.query(HostAppearance).filter_by(campaign_id=cid,scene=p.target)})
        selections=[]
        if any(s.original.strip() for s in p.selections):
            objects, candidates=catalog(db,actor.id,cid)
            taken={name_key(x.kind,x.label) for x in [*objects.values(),*candidates]}
        for s in p.selections:
            if not s.original.strip():
                selections.append(s.model_dump(exclude={"original"}))
                continue
            label=s.original.strip()
            name=name_key("person",label)
            if name in taken:
                raise HTTPException(409,"Recheck duplicate name")
            taken.add(name)
            person=create_object(db,cid,"person",None,label,None)
            selections.append(dict(person=person,purpose=s.purpose))
        saved=update(db, actor, cid, PrepAction(**intent, revision=p.revision, target=None if p.action in ("meet","attitude") else p.target,
               person=p.target if p.action in ("meet","attitude") else p.person if p.action=="remove" else None,
               note_id=p.resource if p.action=="revise_note" else None,
               confirmed=p.confirmed if p.action=="person" and p.source else False,
               action="note" if p.action in ("prepare_note","revise_note") else p.action, label=p.label,
               source=p.source.model_dump() if p.source else None, body=p.body, session_id=p.session_id,
               selections=selections),commit=False)
        if p.action=="cast":
            cast=review.cast_changes(db,cid,p.target,before,saved.ids)
            saved.created=sum(x["new"] for x in cast)
            db.get(HostReceipt,(actor.id,operation)).result=saved.model_dump()
            return dict(cast=cast)
        return dict(ids=saved.ids)
    elif p.action in ACTION_SCOPE and p.action!="complete":
        effect=review.execute(db,actor,p,scope,operation)
        db.get(HostState,cid).revision+=1
        return effect
    else:
        text = p.body
        action = p.action
        if p.action in ("event", "clue"):
            text = FieldChange(version=1, category=p.action, key=operation, name=p.label,
                    scene_key=p.target or "free", scene_name=p.plan or "—",
                    result=p.body, detail="").model_dump_json()
            action = "change"
        play.play_action(cid, play.PlayAction(**intent, revision=p.revision, action=action,
                         record_id=p.target if p.action=="complete" else None,
                         session_id=p.session_id, body=text, plan=p.plan if action=="end" else ""), actor, db)


@router.post("/decision", openapi_extra=only)
def decide(campaign_id: str, body: Decision, user: CurrentUser = Depends(get_current_user),
           db: Session = Depends(get_db)) -> str:
    campaign = check(db, user, campaign_id)
    item = requests(db, user.id, campaign_id).filter_by(request_id=str(body.request_id)).with_for_update().first()
    if not item:
        raise HTTPException(404, "Draft unavailable")
    if item.result["status"] != "pending":
        return item.result["status"]
    view = inspect(db, user, item, campaign)
    if view["proof"] != body.proof or (body.approve and not view["can_apply"]):
        raise HTTPException(409, "Reload and compare")
    p = Proposal.model_validate(item.result["draft"])
    if view["changes"].get("recover") and not body.approve:
        raise HTTPException(409, "Original saved. Complete the link first.")
    result = dict(item.result, status="applied" if body.approve else "rejected")
    originals={}
    if body.approve and p.action=="recap":
        originals={x["index"]:x["signature"] for x in view["changes"]["events"]}
        if body.selected is None:
            body.selected=list(originals)
        if not set(body.selected)<=originals.keys():
            raise HTTPException(422,"Remove repeated events")
        edited=set()
        for edit in body.revisions:
            if edit.index not in body.selected or edit.index in edited or not edit.text.strip():
                raise HTTPException(422,"Recheck event correction")
            edited.add(edit.index)
            p.memories[edit.index].text=edit.text
    elif body.revisions:
        raise HTTPException(422,"Unexpected event correction")
    if body.approve and body.selected is not None:
        keep=set(body.selected)
        options=p.memories if p.action=="recap" else p.selections
        if p.action not in ("cast","recap") or not keep or len(keep)!=len(body.selected) or not keep<=set(range(len(options))):
            raise HTTPException(422,"Recheck selection")
        result["selected"]=sorted(keep)
        if len(keep)!=len(options):
            result["status"]="partial"
        if p.action=="recap":
            p.memories=[p.memories[i] for i in sorted(keep)]
        else:
            p.selections=[p.selections[i] for i in sorted(keep)]
    if body.approve and body.correction is not None:
        if p.action not in ("prepare_note","revise_note","note","append","task","attitude","purpose"):
            raise HTTPException(422,"Recheck proposed text")
        p.body=body.correction
        result["correction"]=p.body
    if body.approve and view["changes"].get("before") is not None:
        result["before"]=view["changes"]["before"]
    item.result = result
    db.flush()
    if body.approve:
        try:
            _,scope,_,_=resolve(db,user.id,result["key"],campaign_id,review=True)
            effect=apply(db,user,campaign_id,p,result["operation"],scope)
            if p.action=="recap":
                if effect["skipped"]:
                    raise HTTPException(409,"Correction duplicates an event")
                effect["skipped"]=view["changes"]["skipped"]
                for index,event in zip(result["selected"],effect["events"],strict=True):
                    event.update(index=index,original_signature=originals[index])
            if effect is not None:
                item.result=dict(result,effect=effect)
        except ValidationError as exc:
            raise HTTPException(422, "Invalid selection") from exc
    db.commit()
    return result["status"]


class Undo(BaseModel):
    request_id: UUID
    revision: int
    proof: str | None = None


@router.post("/undo", openapi_extra=only)
def reverse_cast(campaign_id: str, body: Undo, user: CurrentUser = Depends(get_current_user),
                 db: Session = Depends(get_db)) -> dict:
    campaign = check(db,user,campaign_id)
    rid = str(body.request_id)
    row = review.require(requests(db,user.id,campaign_id).filter_by(request_id=rid).first())
    if row.result.get("reversed"):
        return row.result["reversed"]
    state = db.get(HostState,campaign_id)
    review.require(state.revision==body.revision)
    plan = review.undo_plan(db,user.id,campaign_id,rid)
    token = sha256(json.dumps([generation(db),user.id,campaign.name,campaign_id,rid,body.revision,
                               plan],sort_keys=True).encode()).hexdigest()
    if not body.proof:
        return dict(items=plan,proof=token)
    review.require(token==body.proof)
    changes = review.undo(db,user.id,campaign_id,rid)
    state.revision+=1
    row.result = dict(row.result,reversed=changes)
    db.commit()
    return changes
