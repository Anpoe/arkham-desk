"""Preview and commit are both owner-only. A preview does not reserve the campaign."""

from collections import Counter
import hashlib
import hmac
import json
import os
from pathlib import Path
import stat
import time
from typing import Any, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ... import auth
from ...auth import CurrentUser
from ...config import CAMPAIGN_UPLOAD_DIR
from ...models import (
    Campaign,
    CampaignFile,
    CampaignResource,
    CampaignMember,
    Character,
    WikiPage,
    WikiTemplate,
    CampaignResourceShare,
    WikiPageShare,
    SessionNote,
    GMSessionNote,
    PlayerSessionNote,
)
from ...models.base import Base
from ...models.hosting import (
    HostState,
    HostRecord,
    HostSession,
    HostReceipt,
    HostAppearance,
    HostPreparationNote,
    HostDetail,
    HostMeeting,
    HostSource,
    HostObject,
)
from .hosting import account, generation
from .upload_files import campaign_upload_paths

Mode = Literal["convert", "delete"]


class Approval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    proof: str = Field(pattern="^[0-9a-f]{64}$")
    issued: int = Field(ge=0)
    remove_open: str | None = None
    narrow: bool = False


class Exposure(BaseModel):
    kind: str
    label: str
    visibility: str


class CampaignImpact(BaseModel):
    mode: Mode
    campaign_id: str
    name: str
    actor: str
    proof: str
    issued: int
    revision: int
    active: str | None
    number: int | None
    sessions: int
    notes: int
    pending_tasks: int
    preparation: int
    receipts: int
    members: int
    characters: int
    uploads: int
    shared: int
    pages: int
    resources: int
    exposures: list[Exposure]
    blocked: str | None


def reference_snapshot(db: Session, c: Campaign) -> dict[str, list[list[Any]]]:
    # Hash all affecting rows, including old pages and shares. Never send
    # these serialized contents outside the transaction.
    cid = c.id
    keys: dict[str, Any] = {
        "characters": Character.in_campaigns([cid]),
        "campaigns": (Campaign.id == cid) | (Campaign.parent_campaign_id == cid),
        "host_records": HostRecord.session_id.in_(
            select(HostSession.id).where(HostSession.campaign_id == cid)
        ),
        "campaign_resource_shares": CampaignResourceShare.resource_id.in_(
            select(CampaignResource.id).where(CampaignResource.campaign_id == cid)
        ),
        "wiki_page_shares": WikiPageShare.page_id.in_(
            select(WikiPage.id).where(WikiPage.campaign_id == cid)
        ),
        "player_session_notes": PlayerSessionNote.session_id.in_(
            select(SessionNote.id).where(SessionNote.campaign_id == cid)
        ),
        "gm_session_notes": GMSessionNote.session_id.in_(
            select(SessionNote.id).where(SessionNote.campaign_id == cid)
        ),
    }
    result = {}
    for table in Base.metadata.tables.values():
        where = keys.get(table.name)
        if where is None:
            if "campaign_id" not in table.c:
                continue
            where = table.c.campaign_id == cid
        cols = [col for col in table.c if col.name not in ("last_accessed_at", "updated_at")]
        result[table.name] = [
            list(row)
            for row in db.execute(select(*cols).where(where).order_by(*table.primary_key.columns))
        ]
    return result


def protect_legacy_cleanup(db: Session, paths: list[str], ids: list[str]) -> list[str]:
    """Reject ambiguous deletion via another campaign or an account purge."""
    managed = [cid for (cid,) in db.query(HostState.campaign_id)]
    if not managed:
        return paths
    retained = {Path(path).resolve() for path in campaign_upload_paths(db, managed)}
    if any(Path(path).resolve() in retained for path in paths):
        raise HTTPException(409, "A private campaign still uses these uploads")
    for (fid,) in db.query(CampaignFile.id).filter(CampaignFile.campaign_id.in_(ids)):
        if foreign_reference(db, fid, managed):
            raise HTTPException(409, "A private campaign still links this file")
    return paths


def foreign_reference(db: Session, fid: str, ids: list[str]) -> bool:
    if not ids:
        return False
    checks = (
        (CampaignResource, CampaignResource.resource_id == fid),
        (WikiPage, (WikiPage.map_file_id == fid) | WikiPage.body.contains(fid)),
        (WikiTemplate, WikiTemplate.body.contains(fid)),
        (HostSession, HostSession.summary.contains(fid) | HostSession.plan.contains(fid)),
    )
    if any(
        db.query(model).filter(model.campaign_id.in_(ids), test).first() for model, test in checks
    ):
        return True
    if db.query(Campaign).filter(Campaign.id.in_(ids), Campaign.description.contains(fid)).first():
        return True
    for model, parent, test in (
        (PlayerSessionNote, SessionNote, PlayerSessionNote.content.contains(fid)),
        (
            GMSessionNote,
            SessionNote,
            GMSessionNote.internal_content.contains(fid)
            | GMSessionNote.external_content.contains(fid),
        ),
        (HostRecord, HostSession, HostRecord.body.contains(fid)),
    ):
        if (
            db.query(model)
            .join(parent, model.session_id == parent.id)
            .filter(parent.campaign_id.in_(ids), test)
            .first()
        ):
            return True
    return False


def safe_files(db: Session, c: Campaign) -> tuple[list[str], list[str], list[list[Any]]]:
    # Keep shared bytes, and reject ambiguous identifiers and unknown sources.
    uploads = db.query(CampaignFile).filter_by(campaign_id=c.id).all()
    members = db.query(CampaignMember).filter_by(campaign_id=c.id).all()
    if (
        c.owner_token_recipe
        or any(m.character_token_recipe for m in members)
        or any(f.token_recipe for f in uploads)
    ):
        raise ValueError("token source requires review")
    names = [c.banner_path, c.owner_token_path, *[f.stored_path for f in uploads]]
    for m in members:
        names.extend([m.character_sheet_path, m.character_art_path, m.character_token_path])
    if any(n and (n in (".", "..") or "/" in n or "\\" in n or ":" in n) for n in names):
        raise ValueError("unexpected path")
    others = [cid for (cid,) in db.query(Campaign.id).filter(Campaign.id != c.id)]
    if any(foreign_reference(db, f.id, others) for f in uploads):
        raise ValueError("attachment referenced by other campaigns")
    retained = {Path(p).resolve() for p in campaign_upload_paths(db, others)}
    root = Path(CAMPAIGN_UPLOAD_DIR)
    unique: list[str] = []
    shared: list[str] = []
    inventory: list[list[Any]] = []
    for path in sorted(set(campaign_upload_paths(db, [c.id]))):
        file = Path(path)
        if not os.path.lexists(path) and file.name == f"{c.id}_sm.webp":
            continue
        for entry in (root, file.parent, file):
            mode = entry.lstat()
            if (
                entry.is_symlink()
                or getattr(mode, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            ):
                raise ValueError("indirect path")
        if (
            not stat.S_ISREG(mode.st_mode)
            or mode.st_nlink != 1
            or not file.resolve().is_relative_to(root.resolve())
        ):
            raise ValueError("unsafe path")
        keep = file.resolve() in retained
        with file.open("rb") as handle:
            checksum = hashlib.file_digest(handle, "sha256").hexdigest()
        inventory.append([str(file.relative_to(root)), mode.st_ino, checksum, keep])
        (shared if keep else unique).append(path)
    return unique, shared, inventory


def preview(
    db: Session, user: CurrentUser, c: Campaign, mode: Mode, issued: int | None = None
) -> tuple[CampaignImpact, list[str]]:
    if c.owner_id != user.id:
        raise HTTPException(403, "Owner only")
    actor = account(db, user, True)
    state = db.get(HostState, c.id)
    if not state or state.owner != user.id:
        raise HTTPException(404, "No personal records")
    if db.get_bind().dialect.name != "sqlite":
        raise HTTPException(409, "Review requires desktop SQLite")
    now = int(time.time())
    if issued is None:
        issued = now
    if not 0 <= now - issued <= 300:
        raise HTTPException(409, "Preview expired")
    sessions = db.query(HostSession).filter_by(campaign_id=c.id).all()
    active = next((s for s in sessions if not s.ended), None)
    records = db.query(HostRecord).filter(HostRecord.session_id.in_([s.id for s in sessions])).all()
    files = {f.id: f.filename for f in db.query(CampaignFile).filter_by(campaign_id=c.id)}
    exposures = []
    for res in c.resources:
        if res.visibility != "gm" or res.shares:
            exposures.append(
                Exposure(
                    kind=res.resource_type,
                    label=files.get(res.resource_id, res.resource_id),
                    visibility=res.visibility or "unknown",
                )
            )
    for page in c.wiki_pages:
        if page.visibility != "gm" or page.shares:
            exposures.append(
                Exposure(kind="wiki", label=page.title, visibility=page.visibility or "unknown")
            )
    characters = db.query(Character).filter(Character.in_campaigns([c.id])).count()
    blocked = None
    remove: list[str] = []
    shared: list[str] = []
    inventory: list[list[Any]] = []
    if mode == "convert":
        from ...routers.campaigns.play import missing

        if c.is_archived or c.is_gm_campaign:
            blocked = "state"
        elif active:
            blocked = "open"
        elif not sessions and missing(db, user, c.id):
            blocked = "needsBooks"
        elif characters:
            blocked = "sheets"
        elif c.members or c.session_notes or c.wiki_templates:
            blocked = "legacy"
    else:
        try:
            remove, shared, inventory = safe_files(db, c)
        except (OSError, ValueError):
            blocked = "files"
    snapshot = reference_snapshot(db, c)
    signature = [
        mode,
        user.id,
        actor.role,
        generation(db),
        issued,
        c.id,
        snapshot,
        inventory,
        blocked,
    ]
    payload = json.dumps(signature, sort_keys=True, default=str).encode()
    proof = hmac.new(
        auth._secret_key().encode(), b"campaign-preview-v1\0" + payload, hashlib.sha256
    ).hexdigest()
    kinds = Counter(r.kind for r in records)
    return CampaignImpact(
        mode=mode,
        campaign_id=c.id,
        name=c.name,
        actor=user.id,
        proof=proof,
        issued=issued,
        revision=state.revision,
        active=active.id if active else None,
        number=active.number if active else None,
        sessions=len(sessions),
        notes=kinds["note"] + kinds["append"],
        pending_tasks=sum(r.kind == "task" and not r.completed_in for r in records),
        preparation=sum(
            len(snapshot[name])
            for name in (
                "host_objects",
                "host_appearances",
                "host_sources",
                "host_preparation_notes",
                "host_meetings",
            )
        ),
        receipts=len(snapshot["host_receipts"]),
        members=len(c.members),
        characters=characters,
        uploads=len(remove),
        shared=len(shared),
        pages=len(c.wiki_pages),
        resources=len(c.resources),
        exposures=exposures,
        blocked=blocked,
    ), remove


def validate(
    db: Session, user: CurrentUser, c: Campaign, mode: Mode, approval: Approval | None
) -> list[str] | None:
    state = db.get(HostState, c.id)
    if state is None:
        if approval:
            raise HTTPException(409, "Campaign changed")
        return None
    if not approval:
        raise HTTPException(409, "Preview and confirm private records first")
    impact, paths = preview(db, user, c, mode, approval.issued)
    if impact.blocked or not hmac.compare_digest(impact.proof, approval.proof):
        raise HTTPException(409, "Review the updated campaign")
    if mode == "convert":
        if impact.exposures and not approval.narrow:
            raise HTTPException(409, "Restrict existing access or cancel")
        for res in c.resources:
            res.visibility = "gm"
            res.shared = False
            res.gm_only = True
            res.shares.clear()
        for page in c.wiki_pages:
            page.visibility = "gm"
            page.shares.clear()
        state.revision += 1
    elif approval.remove_open != impact.active:
        raise HTTPException(409, "Confirm deletion of the unfinished session")
    return paths


def forget(db: Session, cid: str) -> None:
    # Keep only the actor, request ID and deleted marker. Receipt payloads
    # (including start aliases) disappear in the same transaction as the group.
    db.query(HostReceipt).filter_by(campaign_id=cid).update(
        dict(campaign_id=None, created=None, action="deleted", fingerprint=None, result=None),
        synchronize_session=False,
    )
    ids = select(HostSession.id).where(HostSession.campaign_id == cid)
    db.query(HostRecord).filter(HostRecord.session_id.in_(ids)).delete(synchronize_session=False)
    for model in (
        HostMeeting,
        HostPreparationNote,
        HostDetail,
        HostSession,
        HostAppearance,
        HostSource,
        HostObject,
        HostState,
    ):
        db.query(model).filter_by(campaign_id=cid).delete(synchronize_session=False)
    db.flush()
