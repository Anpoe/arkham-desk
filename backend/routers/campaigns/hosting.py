"""Signed-in private hosting. No additional data on public campaign summaries."""

from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...models import Campaign
from ...models.base import utc_iso
from ...models.hosting import HostReceipt, HostSession, HostState
from ...services.campaigns.hosting import account, check_request, generation, lock_writes, target
from ._schemas import CampaignCreate
from .core import stage_campaign
from ...services.campaigns.lifecycle import CampaignImpact, Mode, preview

from .origins import router as origins_router
from .stage import router as stage_router

router = APIRouter()
router.include_router(origins_router)
router.include_router(stage_router)


class Intent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    actor: str
    generation: UUID
    request_id: UUID


class RequiredBook(BaseModel):
    source_id: str = Field(min_length=1, max_length=128)
    digest: str = Field(pattern="^[a-f0-9]{64}$")
    page: int = Field(ge=1)


class NewCampaign(Intent):
    required_books: list[RequiredBook] = Field(default_factory=list, max_length=20)
    campaign: CampaignCreate
    intent: Literal["create", "host"] = "create"


class Created(BaseModel):
    campaign_id: str
    request_id: str
    name: str
    created: str | None
    intent: str
    system: str | None
    open_request: str | None
    last_number: int | None = None
    active: bool = False


class Recent(BaseModel):
    generation: str
    actor: str
    writable: bool
    creations: list[Created]
    deleted: list[str]


def created(row: HostReceipt, campaign: Campaign) -> Created:
    return Created(
        campaign_id=campaign.id,
        name=campaign.name,
        request_id=row.request_id,
        created=utc_iso(row.created),
        intent=(row.result or {})["intent"],
        system=campaign.system_name,
        open_request=(row.result or {}).get("open_request"),
    )


@router.get("/hosting/recent", response_model=Recent, openapi_extra=api_keys.EXCLUDED)
def recent(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    actor = account(db, user)
    rows = (
        db.query(HostReceipt, Campaign)
        .join(Campaign, Campaign.id == HostReceipt.campaign_id)
        .join(HostState, Campaign.id == HostState.campaign_id)
        .filter(
            HostReceipt.actor == actor.id,
            HostReceipt.action == "create",
            Campaign.owner_id == actor.id,
            HostState.owner == actor.id,
        )
        .order_by(HostReceipt.created.desc(), HostReceipt.request_id)
        .all()
    )
    items = [created(receipt, c) for receipt, c in rows]
    if items:
        latest = {}
        for session in (
            db.query(HostSession)
            .filter(HostSession.campaign_id.in_([i.campaign_id for i in items]))
            .order_by(HostSession.number)
        ):
            latest[session.campaign_id] = session
        for item in items:
            if current := latest.get(item.campaign_id):
                item.last_number = current.number
                item.active = not current.ended
    return Recent(
        generation=generation(db),
        actor=actor.id,
        writable=actor.role == "admin" and actor.campaign_access is not False,
        creations=items,
        deleted=[
            rid
            for (rid,) in db.query(HostReceipt.request_id).filter_by(
                actor=actor.id, action="deleted"
            )
        ],
    )


@router.post("/hosting/create", response_model=Created, openapi_extra=api_keys.EXCLUDED)
def create_personal(
    body: NewCampaign, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
):
    lock_writes(db)
    actor = account(db, user, True)
    payload = body.model_dump(mode="json")
    if not body.required_books:
        payload.pop("required_books")
    if len({i.source_id for i in body.required_books}) != len(body.required_books):
        raise HTTPException(422, "Duplicate requirement")
    receipt, digest = check_request(db, user, payload, "create")
    if receipt:
        return created(receipt, target(db, actor.id, str(receipt.campaign_id)))
    if body.campaign.is_gm_campaign or body.campaign.resources:
        raise HTTPException(422, "Blank personal campaigns only")
    campaign = stage_campaign(body.campaign, user, db)
    db.add(HostState(campaign_id=campaign.id, owner=actor.id))
    db.flush()
    receipt = HostReceipt(
        actor=actor.id,
        request_id=str(body.request_id),
        campaign_id=campaign.id,
        action="create",
        fingerprint=digest,
        result={
            "required_books": payload.get("required_books", []),
            "intent": body.intent,
            "open_request": str(uuid4()) if body.intent == "host" else None,
        },
    )
    db.add(receipt)
    db.flush()
    answer = created(receipt, campaign)
    db.commit()
    return answer


@router.get(
    "/{campaign_id}/hosting/impact", response_model=CampaignImpact, openapi_extra=api_keys.EXCLUDED
)
def campaign_impact(
    campaign_id: str,
    mode: Mode,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # One read snapshot. No transaction is held while the user decides.
    if (
        db.get_bind().dialect.name == "sqlite"
        and not db.connection().connection.driver_connection.in_transaction
    ):
        db.connection().exec_driver_sql("BEGIN")
    actor = account(db, user)
    campaign = target(db, actor.id, campaign_id)
    return preview(db, user, campaign, mode)[0]


class CleanupStatus(BaseModel):
    id: str
    state: str


@router.get("/hosting/cleanup", response_model=list[CleanupStatus], openapi_extra=api_keys.EXCLUDED)
def pending_uploads(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    from ...models.hosting import DeferredUpload

    actor = account(db, user, True)
    return [
        CleanupStatus(id=j.id, state=j.state)
        for j in db.query(DeferredUpload).filter_by(owner=actor.id)
    ]


@router.post(
    "/hosting/cleanup/{job_id}", response_model=CleanupStatus, openapi_extra=api_keys.EXCLUDED
)
def retry_upload(
    job_id: str, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
):
    from ...services.campaigns.deferred import attempt

    lock_writes(db)
    actor = account(db, user, True)
    return CleanupStatus(id=job_id, state=attempt(db, actor.id, job_id))
