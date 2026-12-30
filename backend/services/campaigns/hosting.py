"""Transaction boundaries shared by personal hosting operations and legacy guards."""

import hashlib
import json
from typing import Any

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser
from ...models import Campaign, User
from ...models.hosting import HostGeneration, HostReceipt, HostSession, HostState


def lock_writes(db: Session) -> None:
    # SQLite's deferred SELECT does not reserve the writer. Finish authorization
    # and idempotency checks *after* acquiring the reservation, even on retries.
    if db.get_bind().dialect.name == "sqlite":
        if not db.connection().connection.driver_connection.in_transaction:
            db.execute(text("BEGIN IMMEDIATE"))
    db.expire_all()


def generation(db: Session) -> str:
    control = db.get(HostGeneration, 1)
    if control is None:
        raise HTTPException(503, "Hosting unavailable")
    return control.generation


def account(db: Session, user: CurrentUser, writing: bool = False) -> User:
    api_keys.assert_session(user)
    q = db.query(User).filter_by(id=user.id)
    actor = (q.with_for_update() if writing else q).populate_existing().first()
    if not actor or actor.role == "guest" or actor.campaign_access is False:
        raise HTTPException(403, "Unavailable")
    if writing and (
        actor.role != "admin" or user.role != "admin" or actor.campaign_access is False
    ):
        raise HTTPException(403, "Personal hosting unavailable")
    return actor


def target(db: Session, actor: str, cid: str, writing: bool = False) -> Campaign:
    q = db.query(Campaign).filter_by(id=cid, owner_id=actor)
    row = (q.with_for_update() if writing else q).populate_existing().first()
    state = db.get(HostState, cid)
    if not row or (state and state.owner != actor) or (row.is_gm_campaign and not state):
        raise HTTPException(404, "Unavailable")
    if writing and (row.is_archived or row.is_gm_campaign):
        raise HTTPException(409, "Read only")
    return row


def check_archive(db: Session, campaign: Campaign, sid: str | None, revision: int | None) -> None:
    state = db.get(HostState, campaign.id)
    if state:
        active = db.query(HostSession).filter_by(campaign_id=campaign.id, open_slot=1).first()
        if (active.id if active else None) != sid or (active and state.revision != revision):
            raise HTTPException(409, "Confirm the current open session before archiving")


def guard_account(db: Session, owner: str) -> None:
    # Preserve pending changes made by the caller while reserving SQLite's writer.
    if (
        db.get_bind().dialect.name == "sqlite"
        and not db.connection().connection.driver_connection.in_transaction
    ):
        db.execute(text("BEGIN IMMEDIATE"))
    if db.query(HostState).filter_by(owner=owner).first():
        raise HTTPException(409, "Private play records protected")


def check_request(
    db: Session, user: CurrentUser, body: dict[str, Any], action: str, cid: str | None = None
) -> tuple[HostReceipt | None, str]:
    if user.id != body["actor"] or generation(db) != body["generation"]:
        raise HTTPException(409, "Reload account and recovery generation")
    fingerprint = hashlib.sha256(
        json.dumps([action, cid, body], sort_keys=True).encode()
    ).hexdigest()
    receipt = db.get(HostReceipt, (user.id, body["request_id"]))
    if receipt:
        if receipt.campaign_id is None:
            raise HTTPException(410, "Deleted")
        target(db, user.id, receipt.campaign_id, True)
        if receipt.fingerprint != fingerprint:
            raise HTTPException(409, "Request changed")
        if receipt.action == "start_alias":
            original = db.get(HostReceipt, (user.id, (receipt.result or {}).get("canonical")))
            if (
                not original
                or original.action != "start"
                or original.campaign_id != receipt.campaign_id
            ):
                raise HTTPException(409, "Missing opening receipt")
            receipt = original
    return receipt, fingerprint
