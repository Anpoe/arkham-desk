"""Owner-only branch excerpts. History and the source library never overwrite each other."""

import hashlib
import json
import sqlite3
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...clock import utcnow_naive
from ...config import get_db
from ...models.hosting import HostReceipt, HostRecord, HostSession, HostState
from ...services.campaigns.hosting import account, check_request, lock_writes, target
from ...services.campaigns.turns import signature
from ...services.library_fs.constants import LibraryFSError
from ...services.library_fs.protection import reserve
from .hosting import Intent
from .stage import read_stage

router = APIRouter()
path = "/{campaign_id}/hosting/episodes"


class Line(BaseModel):
    index: int
    role: str
    text: str
    known: bool
    adopted: bool


class Branch(BaseModel):
    id: str
    module: str
    title: str
    version: str
    lines: list[Line]


class Excerpt(BaseModel):
    branch: str
    title: str
    first: int
    last: int
    record: str
    session: str
    available: bool


class Episodes(BaseModel):
    actor: str
    campaign_id: str
    generation: str
    revision: int
    branches: list[Branch]
    history: list[Excerpt]


class Adopt(Intent):
    revision: int
    session: UUID
    branch: str = Field(min_length=1, max_length=128)
    version: str
    first: int = Field(ge=1)
    last: int = Field(ge=1)
    accept_legacy: bool = False
    indexes: list[int] | None = Field(None, min_length=1, max_length=12000)


def line_key(mid, bid, index, turn):
    src = turn.get("_origin")
    known = isinstance(src, dict) and all(src.get(k) for k in ("id", "branch", "revision"))
    location = src if known else [bid, index]
    payload = json.dumps([mid, location, signature(turn)], sort_keys=True)
    return hashlib.sha256(payload.encode()).hexdigest(), known


def load(db, user, cid, response, selected=None):
    view = read_stage(cid, response, user, db)
    valid = {m.id for m in view.modules}
    return read_authorized(db, user, cid, view.generation, view.revision,valid,selected)


def read_authorized(db,user,cid,epoch,revision,valid,selected=None):
    previous = [r.result for r in db.query(HostReceipt).filter_by(
        actor=user.id, campaign_id=cid, action="excerpt"
    ).order_by(HostReceipt.created) if r.result]
    used = {key for r in previous for key in r["keys"]}
    identities = {}
    branches = []
    if valid:
        try:
            store = reserve(db)
            rows = store.execute(
                "SELECT id,body FROM library WHERE owner=? AND kind='sessions'", (user.id,)
            )
            for bid, raw in rows:
                if selected and (bid not in selected if isinstance(selected,set) else bid != selected):
                    continue
                doc = json.loads(raw)
                binding = doc.get("hostCampaign")
                if binding and (not isinstance(binding, dict) or binding.get("id") != cid):
                    continue
                mid = doc.get("moduleId")
                if mid not in valid or doc.get("id") != bid:
                    continue
                lines = []
                for i, t in enumerate(doc.get("turns") or [], 1):
                    if (not isinstance(t, dict) or t.get("privateTo") or t.get("witnesses") or t.get("note")
                            or t.get("hostKind") in ("query", "recap")
                            or t.get("role") not in ("assistant", "user")
                            or not isinstance(t.get("text"), str) or not t["text"].strip()):
                        continue
                    key, known = line_key(mid, bid, i, t)
                    identities[bid, i] = key
                    lines.append(Line(index=i, role=t["role"], text=t["text"], known=known,
                                      adopted=key in used))
                branches.append(Branch(id=bid, title=doc.get("title") or bid, module=mid,
                                       version=hashlib.sha256(raw.encode()).hexdigest(), lines=lines))
        except (sqlite3.Error, LibraryFSError, TypeError, ValueError, AttributeError) as exc:
            raise HTTPException(409, "Recheck source") from exc
    history = [
        Excerpt(branch=r["branch"], title=r["title"], first=r["first"], last=r["last"],
                record=r["record_id"], session=r["session_id"],
                available=all(identities.get((r["branch"], i)) == k
                              for i, k in zip(r["indexes"], r["keys"], strict=True)))
        for r in previous
    ]
    return Episodes(actor=user.id, generation=epoch, campaign_id=cid,
                    revision=revision, branches=branches, history=history), identities


@router.get(path, openapi_extra=api_keys.EXCLUDED)
def episodes(campaign_id: str, response: Response, user: CurrentUser = Depends(get_current_user),
             db: Session = Depends(get_db)) -> Episodes:
    return load(db, user, campaign_id, response)[0]


@router.post(path, openapi_extra=api_keys.EXCLUDED)
def append_excerpt(campaign_id: str, body: Adopt, response: Response,
                   user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)) -> str:
    lock_writes(db)
    target(db, account(db, user, True).id, campaign_id, True)
    # Retain the fingerprint of pre-selection requests for lost-response recovery.
    old, fingerprint = check_request(db, user, body.model_dump(mode="json", exclude_none=True), "excerpt", campaign_id)
    if old:
        return old.result["record_id"]
    state = db.get(HostState, campaign_id)
    session = db.get(HostSession, str(body.session))
    if not state or state.revision != body.revision or not session or session.campaign_id != campaign_id:
        raise HTTPException(409, "Recheck campaign")
    current, identities = load(db, user, campaign_id, response, body.branch)
    source = next((s for s in current.branches if s.id == body.branch), None)
    if not source or source.version != body.version:
        raise HTTPException(409, "Recheck branch")
    lines = [t for t in source.lines if body.first <= t.index <= body.last]
    if not lines or lines[0].index != body.first or lines[-1].index != body.last:
        raise HTTPException(409, "Recheck range")
    chosen = [t for t in lines if not t.adopted]
    if body.indexes is not None:
        requested = set(body.indexes)
        chosen = [t for t in chosen if t.index in requested]
        if [t.index for t in chosen] != body.indexes:
            raise HTTPException(409, "Recheck selected messages")
    if not chosen or (not body.accept_legacy and any(not t.known for t in chosen)):
        raise HTTPException(409, "Recheck excerpt")
    text = "\n\n".join(t.text for t in chosen)
    if len(text) > 12000:
        raise HTTPException(422, "Select a shorter excerpt")
    record = HostRecord(session_id=session.id, kind="append" if session.ended else "note",
                        body=text, occurred=utcnow_naive())
    db.add(record)
    db.flush()
    state.revision += 1
    result = dict(action="excerpt", revision=state.revision, record_id=record.id,
                  session_id=session.id, request_id=str(body.request_id), branch=source.id,
                  title=source.title, first=chosen[0].index, last=chosen[-1].index, version=source.version,
                  indexes=[t.index for t in chosen], keys=[identities[source.id, t.index] for t in chosen])
    db.add(HostReceipt(actor=user.id, campaign_id=campaign_id, request_id=str(body.request_id),
                       action="excerpt", fingerprint=fingerprint, result=result))
    db.commit()
    return result["record_id"]
