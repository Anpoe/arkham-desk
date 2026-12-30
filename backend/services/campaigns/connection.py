"""Dedicated campaign credentials. A wildcard REST key never confers this grant."""

from datetime import datetime, timezone
import json
from uuid import UUID, uuid4
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ... import api_keys
from ...models import ApiKey, User
from ...models.hosting import HostReceipt, HostState
from .hosting import generation, target
from .preparation_types import Selection, SourceKey

PREFIX = "personal-host/"
enabled_owners: set[str] = set()
Mode = Literal["read", "draft", "review"]
Capability = Literal["create", "wiki", "wiki_only", "organize", "prepare", "original", "play", "memory", "cards", "branches", "sources", "rules","tags","combat"]


def binding(owner, epoch, cid, mode, branch=None, refs=None, capabilities=None, compare=None):
    data = [owner, epoch, cid, mode, branch, refs or []]
    if capabilities:
        data.append(sorted(set(capabilities)))
        if compare:
            data.append(compare)
    scope = json.dumps(data, separators=(",", ":"))
    return {PREFIX + scope: "read" if mode == "read" else "write"}


def parse(permissions):
    if not permissions or len(permissions) != 1:
        return None
    name = next(iter(permissions))
    if not name.startswith(PREFIX):
        return None
    try:
        owner, epoch, cid, mode, branch, refs, *extra = json.loads(name[len(PREFIX):])
        caps = extra[0] if extra else []
        compare = extra[1] if len(extra)>1 else None
        if mode in ("read", "draft", "review") and permissions == binding(owner, epoch, cid, mode, branch, refs, caps,compare):
            return owner, epoch, cid, mode, branch, refs, caps, compare
    except (ValueError, TypeError):
        pass
    return None


def desktop_binding(db, owner, cid):
    # Internal receipt identity, never a network credential.
    from types import SimpleNamespace
    from typing import get_args
    user = db.get(User, owner)
    if not user or user.role != "admin" or user.campaign_access is False or not cid:
        raise HTTPException(403, "Personal hosting unavailable")
    campaign = target(db, owner, cid, True)
    state = db.get(HostState, campaign.id)
    if not state:
        raise HTTPException(409, "Open the campaign in the app first")
    epoch = generation(db)
    permissions = binding(owner, epoch, cid, "review", capabilities=set(get_args(Capability))-{"wiki_only"})
    key = SimpleNamespace(id=f"desktop:{epoch}:{owner}:{cid}", permissions=permissions, expires_at=None)
    return key, parse(permissions), campaign, state


def resolve(db, owner, key_id, cid=None, *, review=False):
    local = db.info.get("desktop_campaign")
    if (review or local) and str(key_id).startswith("desktop:"):
        value = desktop_binding(db, owner, cid or (local and local[1]))
        if key_id != value[0].id or (not review and local != (owner, value[2].id)):
            raise HTTPException(403, "Desktop campaign unavailable")
        return value
    key = db.query(ApiKey).filter_by(id=key_id, user_id=owner).populate_existing().first()
    user = db.query(User).filter_by(id=owner).populate_existing().first()
    scope = parse(key.permissions) if key else None
    if (owner not in enabled_owners or not api_keys.keys_enabled() or not scope or scope[0] != owner
            or not user or user.role != "admin" or user.campaign_access is False
            or api_keys.is_expired(key.expires_at, datetime.now(timezone.utc))
            or scope[1] != generation(db) or (cid and cid != scope[2])):
        raise HTTPException(403, "Connection unavailable or outside the binding. Check access in 战役 → 主持连接 / Campaign → Host connections.")
    if scope[5]:
        from .references import validate
        db.info["personal_refs"] = validate(db, user, scope[5])
    campaign = target(db, owner, scope[2], True)
    state = db.get(HostState, campaign.id)
    if not state:
        raise HTTPException(409, "Open the campaign in the app first")
    return key, scope, campaign, state


class Ref(SourceKey):
    digest: str = Field(pattern="^[a-f0-9]{64}$", max_length=64)


class Pick(Selection):
    original: str = Field("", max_length=120)
    person: str | None = Field(None, max_length=36)
    source: Ref | None = None


class EntryEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    module_id: str = Field(min_length=1,max_length=128)
    digest: str = Field(max_length=64)
    entry_id: str = Field("",max_length=128)
    kind: str = Field("",max_length=40)
    name: str = Field("",max_length=200)
    text: str | None = Field(None,max_length=12000)
    links: list[Annotated[str, Field(max_length=128)]] | None = Field(None,max_length=100)
    when: str | None = Field(None,max_length=200)
    order: int | None = Field(None,ge=0,le=100000)
    x: int | None = Field(None,ge=-100000,le=100000)
    y: int | None = Field(None,ge=-100000,le=100000)


Identity = Annotated[str, Field(min_length=1,max_length=96)]


class Memory(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["fact","testimony","guess","plan","fiction","uncertain","transfer","gain","void"]
    text: str = Field(min_length=1,max_length=400)
    quote: str = Field(min_length=1,max_length=2000)
    source: str = Field(min_length=1,max_length=200,description="Campaign record ID or external:<stable document and line>. External evidence is unverified.")
    people: list[Identity] = Field(default_factory=list,max_length=30)
    known_to: list[Identity] = Field(default_factory=list,max_length=30)
    location: Identity | None = None
    scene: Identity | None = None
    time: str = Field("",max_length=100)
    uncertainty: str = Field("",max_length=500)
    corrects: Identity | None = None
    reason: str = Field("",max_length=500)
    lot: Identity | None = None
    item: str = Field("",max_length=120)
    quantity: int = Field(1,ge=1,le=999999)
    sender: Identity | None = None
    recipient: Identity | None = None
    settled_record: Identity | None = Field(None,description="Use kind=fact and this record ID to cite a play change. Never propose gain or transfer from an existing settlement.")


class CardField(BaseModel):
    model_config=ConfigDict(extra="forbid",allow_inf_nan=False)
    field: Identity
    value: Annotated[str,Field(max_length=1000)] | Annotated[int,Field(ge=-1000000,le=1000000)] | bool


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    campaign_id: str = Field(min_length=1, max_length=36)
    request_id: UUID = Field(json_schema_extra={"maxLength": 36})
    revision: int = Field(ge=0, le=2147483647)
    action: Literal["start", "end", "note", "task", "append", "prepare_note", "place",
                    "scene", "person", "cast", "focus", "arrive", "join", "create",
                    "module", "book", "event", "clue", "meet",
                    "attitude", "remove", "purpose", "revise_note", "complete", "undo_cast",
                    "wiki_create", "wiki_update", "detach", "cite", "uncite", "repair",
                    "favorite", "unfavorite", "bookmark", "unbookmark", "edit_entries", "chapter",
                    "recap","guest","excerpt","card_create","card_update","tag","untag","relink_book",
                    "rebind","unlink_source"]
    confirmed: bool = False
    memories: list[Memory] = Field(default_factory=list,max_length=30)
    fields: list[CardField] = Field(default_factory=list,max_length=24)
    first: int = Field(1,ge=1,le=1000000)
    last: int = Field(1,ge=1,le=1000000)
    person: str | None = Field(None,max_length=64)
    resource: str | None = Field(None,max_length=128)
    resource_kind: Literal["map","book","module","rule","gallery","card"] | None = None
    edits: list[EntryEdit] = Field(default_factory=list,max_length=50)
    allow_stubs: bool = False
    target: str | None = Field(None, max_length=128, description="Object ID. For undo_cast use original request_id. For wiki_update use page ID plus digest. For revise_note use new location or null and resource=note ID. For remove/purpose use scene ID plus person. For cite use scene/person ID plus resource_kind and resource ID. For repair/uncite use citation ID.")
    session_id: str | None = Field(None, max_length=36)
    label: str = Field("", max_length=200)
    body: str = Field("", max_length=12000)
    plan: str = Field("", max_length=2000)
    source: Ref | None = None
    selections: list[Pick] = Field(default_factory=list, max_length=100)
    page: int = Field(default=1, ge=1, le=1000000)
    digest: str = Field("", max_length=64)


ACTION_SCOPE = {
    "tag":"tags","untag":"tags","relink_book":"sources",
    "recap":"memory","guest":"memory","card_create":"cards","card_update":"cards","excerpt":"branches",
    "create":"create", "wiki_create":"wiki", "wiki_update":"wiki", "complete":"play",
    "edit_entries":"original", "chapter":"original",
    **dict.fromkeys(("attitude","remove","purpose","revise_note","undo_cast","rebind","unlink_source"),"prepare"),
    **dict.fromkeys(("detach","cite","uncite","repair"),"sources"),
    **dict.fromkeys(("favorite","unfavorite","bookmark","unbookmark"),"organize"),
}


def actions(scope):
    if scope[3] == "read":
        return []
    if "wiki_only" in scope[6]:
        return ["wiki_create","wiki_update"]
    return [a for a in Proposal.model_fields["action"].annotation.__args__
            if (a not in ACTION_SCOPE or ACTION_SCOPE[a] in scope[6])
            and (a!="relink_book" or any(r[0]=="book" for r in scope[5]))
            and (a!="excerpt" or scope[4]) and (a!="join" or any(r[0]=="card" for r in scope[5]))
            and (a not in ("book","module") or any(r[0]==a for r in scope[5]))]


USAGE = {
    "rebind":"target local person, scene or place ID and new source triple from preparation. Verify ambiguous choices before setting confirmed. Keeps local history.",
    "unlink_source":"target local ID. Keep local identity, appearances and history, remove only the link to the original.",
    "tag":"resource_kind=book or map, resource ID and label. Changes a shared tag.",
    "untag":"remove one shared tag by resource_kind, resource ID and label. Keeps unrelated tags.",
    "relink_book":"target ID of a selected changed book plus new digest and page. Rechecks this campaign only. Review older citations separately.",
    "recap":"session_id and memories with source, quote, kind, text, people and known_to IDs. Keep uncertainty as testimony, guess, plan, fiction or uncertain. Only gain (recipient, item, quantity) or transfer (also sender and lot from party) moves guest items. Default to fact and cite existing results by settled_record, including paraphrases in notes. Record a distinct second delivery of the same item to that recipient at the table before citing it. Correct using corrects=event ID + reason. Reverse latest movement with kind=void.",
    "guest":"label and current session_id. Creates a party member without a sheet.",
    "excerpt":"target authorized branch, digest=branch version, first and last visible turn numbers, session_id. Never regenerates.",
    "card_create":"target schema ID from cards, label, fields. Permanent owner-only card.",
    "card_update":"target selected card ID + digest from cards and scalar fields. Permanent across all campaigns.",
    "start":"Only when asked to start a new session. No session_id.",
    "end":"session_id, optional body summary and plan. Carry open tasks.",
    "note":"session_id + body for the current session.",
    "task":"session_id + body. Creates an open task.",
    "append":"Ended session_id + body. Never advances the current session.",
    "prepare_note":"body, optional target location or scene. No arrival.",
    "focus":"target place/scene ID or null to clear. Never moves the party.",
    "place":"label or source triple from preparation.",
    "scene":"target place ID + label or source triple.",
    "person":"label or source triple. Resolve ambiguity before setting confirmed. Does not cast.",
    "cast":"target scene + selections. Each uses person ID, source triple or original name, with purpose. Resolve ambiguous source first, then set confirmed on that selection.",
    "arrive":"session_id + target place ID.",
    "meet":"session_id + target person ID at actual place.",
    "clue":"session_id, label, body up to 400, optional target scene.",
    "event":"session_id, label, body up to 400, optional target scene.",
    "module":"target ID and digest from references.",
    "book":"target ID and digest from references, page.",
    "join":"target selected card ID. Preserves other memberships.",
    "create":"label for a new separate game. This grant never switches games.",
    "wiki_create":"label, body. Linked blank pages require allow_stubs and review.",
    "wiki_update":"target page ID, digest from detail, body. Keep title.",
    "revise_note":"resource=note ID, body, target=location ID or null to unfile.",
    "purpose":"target scene, person ID and body for acting notes.",
    "remove":"target scene + person ID. Keeps history and person.",
    "attitude":"target person + body. Empty restores source.",
    "complete":"session_id and target task ID.",
    "undo_cast":"target original cast request_id. Only unused additions can be removed.",
    "detach":"resource_kind=module or book, target=ID + current digest. Files stay.",
    "cite":"target scene/person, resource_kind, resource ID, page, label for purpose, body for quote. Gallery requires plan=module ID.",
    "repair":"target citation ID, same source fields as cite. Replaces this use only.",
    "uncite":"target citation ID. Source stays.",
    "favorite":"resource_kind and resource ID of a scoped book/map.",
    "unfavorite":"resource_kind and resource ID of a scoped book/map.",
    "bookmark":"resource_kind=book, resource book ID, page, label and optional body.",
    "unbookmark":"resource_kind=book, resource book ID and target bookmark ID.",
    "edit_entries":"edits[] with module_id and digest from detail, entry_id for updates. Omit entry_id for new kind + name. Optional person to link one new NPC. Shared original.",
    "chapter":"label with optional target parent module and digest. Initial edits use module_id=new, digest empty. Shared original.",
}


def requests(db, owner, cid):
    return db.query(HostReceipt).filter_by(
        actor=owner, campaign_id=cid, action="proposal"
    ).order_by(HostReceipt.created.desc())


def propose(db, owner, key_id, body):
    _, scope, _, state = resolve(db, owner, key_id, body.campaign_id)
    if scope[3] == "read":
        raise HTTPException(403, "Read only")
    raw = body.model_dump(mode="json")
    rid = str(body.request_id)
    old = db.get(HostReceipt, (owner, rid))
    if old:
        if (old.campaign_id == state.campaign_id and old.action == "proposal"
                and old.result["key"] == key_id and Proposal.model_validate(old.result["draft"]) == body):
            return old.result["status"]
        raise HTTPException(409, "Request unavailable")
    if body.action not in actions(scope):
        raise HTTPException(403, "Action outside the grant. See status. For a new game use Campaigns → New campaign.")
    if body.edits and body.action not in ("edit_entries","chapter"):
        raise HTTPException(422, "Unexpected edits")
    if bool(body.memories)!=(body.action=="recap") or (body.fields and not body.action.startswith("card_")):
        raise HTTPException(422,"Check action payload")
    if body.action in ("guest","recap","excerpt","complete") and not body.session_id:
        raise HTTPException(422,"Specify session_id")
    if state.revision != body.revision:
        raise HTTPException(409, "Re-read the campaign; nothing saved")
    if body.action in ("module", "book", "join", "arrive", "scene", "cast") and not body.target:
        raise HTTPException(422, "Specify target")
    if body.action in ("end", "append", "note", "task", "arrive", "event", "clue", "meet") and not body.session_id:
        raise HTTPException(422, "Specify session_id")
    if body.action in ("book","module") and not any(
        x["id"]==body.target and x["kind"]==body.action and x["digest"]==body.digest
        for x in db.info.get("personal_refs",[]) if scope[5]
    ):
        raise HTTPException(403, "Select this resource in the application first")
    if body.action == "join" and not any(x[0]=="card" and x[1]==body.target for x in scope[5]):
        raise HTTPException(403, "Select the character in the application first")
    if body.action == "meet" and not body.target:
        raise HTTPException(422, "Specify the person")
    if body.action == "cast" and not body.selections:
        raise HTTPException(422, "Specify selections")
    if body.action in ("note", "task", "append", "prepare_note") and not body.body.strip():
        raise HTTPException(422, "Empty text")
    if body.action in ("event","clue") and (not body.label.strip() or not body.body.strip() or len(body.body)>400):
        raise HTTPException(422,"Specify label and a short result")
    if body.action == "create" and not body.label.strip():
        raise HTTPException(422, "Name required")
    if any(int(bool(s.person))+int(bool(s.source))+int(bool(s.original.strip())) != 1 for s in body.selections):
        raise HTTPException(422,"Choose exactly one identity per selection")
    if body.action != "cast" and body.selections:
        raise HTTPException(422, "Unexpected selections")
    # Older play readers validate every nonempty result against their five-field
    # receipt projection. Empty session means no session fact was written.
    result = dict(request_id=rid,session_id=body.session_id or "",action="proposal",
                  revision=state.revision,record_id=None,key=key_id,epoch=scope[1],
                  draft=raw,status="pending",operation=str(uuid4()))
    db.add(HostReceipt(actor=owner, request_id=rid, campaign_id=state.campaign_id,
                       action="proposal", result=result))
    db.commit()
    return "pending"
