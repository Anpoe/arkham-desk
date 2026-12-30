"""Personal campaign preparation, never exposed via API keys."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...services.campaigns.preparation_types import (
    Candidate,
    Meeting,
    PrepAction,
    PrepNote,
    PrepObject,
    PrepReceipt,
    PrepVerification,
)
from .play import SessionView, Appearance

router = APIRouter()
path = "/{campaign_id}/hosting/preparation"


class PreparationView(BaseModel):
    campaign_id: str
    actor: str
    generation: str
    revision: int
    writable: bool
    focus: str | None
    place: str | None
    sessions: list[SessionView]
    objects: list[PrepObject]
    notes: list[PrepNote]
    candidates: list[Candidate]
    appearances: list[Appearance]
    meetings: list[Meeting]
    receipts: list[PrepReceipt]


@router.get(path, openapi_extra=api_keys.EXCLUDED)
def read_preparation(
    campaign_id: str, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
) -> PreparationView:
    from ...services.campaigns.preparation import read

    return PreparationView(**read(db, user, campaign_id))


@router.post(path, openapi_extra=api_keys.EXCLUDED)
def update_preparation(
    campaign_id: str,
    body: PrepAction,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PrepReceipt:
    from ...services.campaigns.preparation import update

    return update(db, user, campaign_id, body)


@router.post(path + "/verify", openapi_extra=api_keys.EXCLUDED)
def verify_preparation(
    campaign_id: str,
    body: PrepAction,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PrepVerification:
    from ...services.campaigns.preparation import verify

    return verify(db, user, campaign_id, body)
