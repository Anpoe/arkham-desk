"""Manual play belongs to one private campaign, never a calendar date."""

from datetime import timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field, ValidationError
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...clock import utcnow_naive
from ...config import get_db
from ...models.base import utc_iso
from ...models.hosting import (
    HostAppearance,
    HostSource,
    HostReceipt,
    HostRecord,
    HostSession,
    HostState,
)
from ...services.campaigns.hosting import account, check_request, generation, lock_writes, target
from ...services.campaigns.preparation_sources import catalog
from .field_log import FieldChange, canonical, presentation, decode
from .party_inventory import Member, PartyRegistration, party_inventory, apply_move
from .hosting import Intent, RequiredBook

router = APIRouter()


class PlayAction(Intent):
    action: Literal["start", "note", "task", "complete", "end", "append", "change", "add_member"]
    revision: int = Field(ge=0)
    session_id: str | None = None
    record_id: str | None = None
    body: str = Field(default="", max_length=20000)
    plan: str = Field(default="", max_length=20000)
    occurred: AwareDatetime | None = None


class Note(BaseModel):
    change: FieldChange | None = Field(default=None, exclude_if=lambda value: value is None)
    id: str
    kind: str
    body: str
    session_id: str
    occurred: str | None
    recorded: str | None
    completed_in: str | None


class SessionView(BaseModel):
    id: str
    number: int
    started: str | None
    ended: str | None
    place: str | None
    summary: str
    plan: str


class PlayReceiptView(BaseModel):
    request_id: str
    session_id: str
    action: str
    revision: int
    record_id: str | None


class ObjectRef(BaseModel):
    id: str
    kind: str
    label: str
    parent: str | None
    revision: int


class Appearance(BaseModel):
    scene: str
    person: str
    purpose: str
    revision: int


class HostSourceRef(BaseModel):
    module_id: str
    revision: int
    digest: str


class Missing(RequiredBook):
    title: str | None = None


def missing(db, user, cid):
    from .origins import resolve
    from ...models import CampaignResource
    from ...models.hosting import HostOrigin

    ops = db.query(HostReceipt).filter_by(campaign_id=cid, actor=user.id)
    creation = ops.filter_by(action="create").first()
    if not creation or not creation.result or ops.filter_by(action="waive").first():
        return []
    result = []
    for data in creation.result.get("required_books", []):
        book = Missing(**data)
        try:
            current = resolve(db, user, "book", book.source_id, book.page)
            if current.digest == book.digest:
                row = db.get(HostOrigin, (cid, "book", book.source_id))
                if (
                    row
                    and row.active
                    and row.digest == book.digest
                    and db.query(CampaignResource)
                    .filter_by(campaign_id=cid, resource_type="book", resource_id=book.source_id)
                    .first()
                ):
                    continue
                book.title = current.title
        except HTTPException:
            pass
        result.append(book)
    return result


class Waiver(Intent):
    revision: int
    confirm_blank: Literal[True]


@router.post("/{campaign_id}/hosting/blank", openapi_extra=api_keys.EXCLUDED)
def allow_blank(
    campaign_id: str,
    body: Waiver,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> bool:
    lock_writes(db)
    actor = account(db, user, True)
    target(db, actor.id, campaign_id, True)
    old, digest = check_request(db, user, body.model_dump(mode="json"), "waive", campaign_id)
    if old:
        return True
    state = db.get(HostState, campaign_id)
    if (
        not state
        or body.revision != state.revision
        or db.query(HostSession).filter_by(campaign_id=campaign_id).first()
        or not missing(db, user, campaign_id)
    ):
        raise conflict()
    state.revision += 1
    db.add(
        HostReceipt(
            actor=user.id,
            campaign_id=campaign_id,
            action="waive",
            request_id=str(body.request_id),
            fingerprint=digest,
        )
    )
    db.commit()
    return True


class PlayView(BaseModel):
    memories: list[dict] | None = Field(default=None,exclude_if=lambda v: v is None)
    citations: list[dict] | None = Field(default=None,exclude_if=lambda v: v is None)
    party: list[Member] = Field(default_factory=list)
    missing_books: list[Missing] = Field(default_factory=list)
    managed: bool
    converted: bool
    objects: list[ObjectRef]
    appearances: list[Appearance]
    sources: list[HostSourceRef]
    actor: str
    generation: str
    campaign_id: str
    writable: bool
    revision: int
    place: str | None
    focus: str | None
    sessions: list[SessionView]
    records: list[Note]
    receipts: list[PlayReceiptView]


@router.get("/{campaign_id}/hosting", response_model=PlayView, openapi_extra=api_keys.EXCLUDED)
def play_view(
    campaign_id: str, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
):
    if (
        db.get_bind().dialect.name == "sqlite"
        and not db.connection().connection.driver_connection.in_transaction
    ):
        db.connection().exec_driver_sql("BEGIN")
    actor = account(db, user)
    campaign = target(db, actor.id, campaign_id)
    state = db.get(HostState, campaign_id)
    sessions = (
        db.query(HostSession).filter_by(campaign_id=campaign_id).order_by(HostSession.number).all()
    )
    notes = (
        db.query(HostRecord)
        .join(HostSession, HostRecord.session_id == HostSession.id)
        .filter(HostSession.campaign_id == campaign_id)
        .order_by(HostRecord.recorded, HostRecord.id)
        .all()
    )
    ops = db.query(HostReceipt).filter_by(campaign_id=campaign_id, actor=user.id).all()
    # Present current names consistently in both the overview and preparation.
    objects, _ = catalog(
        db, actor.id, campaign_id, include_sources=actor.role == user.role == "admin"
    )
    memories = citations = None
    if actor.role == user.role == "admin" and not campaign.is_gm_campaign and any(
            op.action=="proposal" and op.result.get("effect") for op in ops):
        from ...services.campaigns import memory, review
        memories = list(memory.events(db,user.id,campaign_id)) or None
        citations = list(review.citation_view(db,user,campaign_id,objects)) or None
    return PlayView(
        memories=memories, citations=citations,
        party=party_inventory(db, actor.id, campaign_id, notes)
        if actor.role == "admin" and not campaign.is_gm_campaign else [],        missing_books=missing(db, user, campaign_id)
        if not sessions and actor.role == "admin"
        else [],
        managed=state is not None,
        converted=bool(campaign.is_gm_campaign),
        objects=[ObjectRef.model_validate(row, from_attributes=True) for row in objects.values()],
        appearances=[
            Appearance.model_validate(row, from_attributes=True)
            for row in db.query(HostAppearance)
            .filter_by(campaign_id=campaign_id)
            .order_by(HostAppearance.scene, HostAppearance.person)
        ],
        sources=[
            HostSourceRef.model_validate(row, from_attributes=True)
            for row in db.query(HostSource)
            .filter_by(campaign_id=campaign_id)
            .order_by(HostSource.module_id)
        ],
        actor=user.id,
        generation=generation(db),
        campaign_id=campaign_id,
        writable=actor.role == "admin"
        and actor.campaign_access is not False
        and not campaign.is_archived
        and not campaign.is_gm_campaign,
        revision=state.revision if state else 0,
        place=state.place if state else None,
        focus=state.focus if state else None,
        sessions=[
            SessionView(
                id=s.id,
                number=s.number,
                started=utc_iso(s.started),
                ended=utc_iso(s.ended),
                place=s.place,
                summary=s.summary,
                plan=s.plan,
            )
            for s in sessions
        ],
        records=[
            Note(
                id=n.id,
                kind=n.kind,
                **(presentation(n.body) if n.kind == "change" else {"body": n.body}),
                session_id=n.session_id,
                occurred=utc_iso(n.occurred),
                recorded=utc_iso(n.recorded),
                completed_in=n.completed_in,
            )
            for n in notes
        ],
        receipts=[
            PlayReceiptView(**r.result)
            for r in ops
            if r.action not in {"create", "start_alias", "prepare", "proposal", "markers"} and r.result
        ],
    )


def conflict():
    return HTTPException(409, "Recheck session and revision")


@router.post(
    "/{campaign_id}/hosting", response_model=PlayReceiptView, openapi_extra=api_keys.EXCLUDED
)
def play_action(
    campaign_id: str,
    body: PlayAction,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    lock_writes(db)
    actor = account(db, user, True)
    campaign = target(db, actor.id, campaign_id, True)
    if body.action in ("change", "add_member") and (campaign.is_gm_campaign or actor.role != "admin"):
        raise HTTPException(403, "Personal hosting only")
    old, digest = check_request(db, user, body.model_dump(mode="json"), body.action, campaign_id)
    if old:
        return old.result
    state = db.get(HostState, campaign_id)
    if not state:
        if body.action not in ("start", "add_member") or body.revision:
            raise conflict()
        state = HostState(campaign_id=campaign_id, owner=actor.id)
        db.add(state)
        db.flush()
    seq = db.query(HostSession).filter_by(campaign_id=campaign_id)
    latest = seq.order_by(HostSession.number.desc()).first()
    now = utcnow_naive()
    action = body.action
    rid = None
    if action == "start" and (
        body.session_id or body.body or body.plan or body.record_id or body.occurred
    ):
        raise conflict()
    if action == "start" and latest and not latest.ended:
        # A different window started from the same precondition. Return the
        # canonical opening receipt. It must never become a second start.
        if latest.opened_revision != body.revision + 1:
            raise conflict()
        for row in db.query(HostReceipt).filter_by(campaign_id=campaign_id, action="start"):
            if row.result and row.result["session_id"] == latest.id:
                result = row.result
                db.add(
                    HostReceipt(
                        actor=actor.id,
                        request_id=str(body.request_id),
                        campaign_id=campaign_id,
                        action="start_alias",
                        fingerprint=digest,
                        result={"canonical": row.request_id},
                    )
                )
                db.commit()
                return result
        raise conflict()
    if state.revision != body.revision:
        raise conflict()
    extra = {}
    if action == "add_member":
        if body.session_id or body.record_id or body.plan or body.occurred:
            raise conflict()
        try:
            profile = PartyRegistration.model_validate_json(body.body)
        except ValidationError as exc:
            raise HTTPException(422, "Invalid party member") from exc
        profile.name = profile.name.strip()
        extra["profile"] = profile.model_dump()
    elif action == "start":
        if latest is None and missing(db, user, campaign_id):
            raise HTTPException(409, "Restore required books or confirm blank hosting")
        session = HostSession(
            campaign_id=campaign_id,
            number=(latest.number if latest else 0) + 1,
            opened_revision=state.revision + 1,
            place=state.place,
        )
        db.add(session)
        db.flush()
    else:
        session = seq.filter_by(id=body.session_id).first()
        if not session or (action == "append") != (session.ended is not None):
            raise conflict()
        if action == "end":
            session.ended = now
            session.open_slot = None
            session.summary = body.body
            session.plan = body.plan
            session.place = state.place
        elif action == "complete":
            task = (
                db.query(HostRecord)
                .join(HostSession, HostRecord.session_id == HostSession.id)
                .filter(
                    HostSession.campaign_id == campaign_id,
                    HostRecord.kind == "task",
                    HostRecord.id == body.record_id,
                )
                .first()
            )
            if not task or task.completed_in:
                raise conflict()
            task.completed_in = session.id
            task.completed = now
            rid = task.id
        else:
            if not body.body.strip():
                raise HTTPException(422, "Missing text")
            occurred = (
                body.occurred.astimezone(timezone.utc).replace(tzinfo=None)
                if body.occurred
                else now
            )
            text = body.body
            if action == "change":
                def changes():
                    return (
                        db.query(HostRecord)
                        .join(HostSession, HostRecord.session_id == HostSession.id)
                        .filter(HostSession.campaign_id == campaign_id, HostRecord.kind == "change")
                        .order_by(HostRecord.recorded.desc(), HostRecord.id.desc())
                    )

                text = canonical(text, changes)
                change = decode(text)
                if change.move or change.undo or change.participant or change.guest:
                    apply_move(db, actor.id, campaign_id, change, changes())
            record = HostRecord(session_id=session.id, kind=action, body=text, occurred=occurred)
            db.add(record)
            db.flush()
            rid = record.id
    state.revision += 1
    result = PlayReceiptView(
        request_id=str(body.request_id),
        session_id="" if action == "add_member" else session.id,
        record_id=rid,
        action=action,
        revision=state.revision,
    )
    db.add(
        HostReceipt(
            actor=actor.id,
            request_id=result.request_id,
            campaign_id=campaign_id,
            action=action,
            fingerprint=digest,
            result={**result.model_dump(), **extra},
        )
    )
    db.commit()
    return result
