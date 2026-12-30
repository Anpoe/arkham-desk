"""Session-only import receipts and personal source links."""

import hashlib
import sqlite3
import json
from pathlib import Path
from uuid import UUID
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, UploadFile, Form, BackgroundTasks
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...models import Book, CampaignResource, Campaign
from ...models.hosting import HostState, HostOrigin, HostImport
from ...services.books.access import can_read_book
from ...services.campaigns.module_summary import ModuleSummary, module_summary
from ...services.campaigns.hosting import account, generation, lock_writes, target
from ...services.library_fs.paths import safe_join, assert_not_linked
from ...services.library_fs.uploads import save_upload
from ...services.library_fs.constants import LibraryFSError
from ...services.library_scan import runner
from ..files.core import MAX_UPLOAD_BYTES

router = APIRouter()
scope = "books/主持资料"


def checksum(file: Path):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def check(db, user, owner, epoch):
    lock_writes(db)
    if account(db, user, True).id != owner or generation(db) != epoch:
        raise HTTPException(409, "Reload")


class ImportStatus(BaseModel):
    request_id: str
    state: Literal["waiting", "busy", "indexed", "open", "missing"]
    book_id: str | None = None


def inspect_import(db, user, row):
    result = ImportStatus(request_id=row.request_id, state="missing")
    relative = scope + "/" + row.filename
    try:
        path = safe_join(relative, must_exist=True)
        assert_not_linked(path)
        if checksum(path) != row.digest:
            return result
    except (OSError, LibraryFSError):
        return result
    book = db.query(Book).filter_by(relative_path=relative).first()
    result.state = "busy" if runner.scan_in_progress() else "waiting"
    if (
        book
        and can_read_book(db, book, user)
        and not book.is_missing
        and Path(book.filepath).resolve() == path.resolve()
    ):
        result.state = "indexed"
        if book.page_count and not book.index_failed:
            from ...indexer import document_page_count

            try:
                if document_page_count(str(path)) != book.page_count:
                    return result
                result.state = "open"
                result.book_id = book.id
            except Exception:
                pass
    return result


def lookup(db, user, key):
    row = db.get(HostImport, (user.id, str(key)))
    if not row or row.generation != generation(db):
        raise HTTPException(404, "Unavailable")
    return row


@router.get("/hosting/imports/{key}", openapi_extra=api_keys.EXCLUDED)
def inspect_pdf(
    key: UUID, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
) -> ImportStatus:
    account(db, user, True)
    return inspect_import(db, user, lookup(db, user, key))


@router.post("/hosting/imports/{key}", openapi_extra=api_keys.EXCLUDED)
def import_pdf(
    key: UUID,
    file: UploadFile,
    actor: str = Form(...),
    epoch: str = Form(...),
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ImportStatus:
    account(db, user, True)
    if (
        (file.size or 0) > MAX_UPLOAD_BYTES
        or not (file.filename or "").lower().endswith(".pdf")
        or file.file.read(5) != b"%PDF-"
    ):
        raise HTTPException(422, "PDF required")
    file.file.seek(0)
    digest = hashlib.file_digest(file.file, "sha256").hexdigest()
    file.file.seek(0)
    check(db, user, actor, epoch)
    row = db.get(HostImport, (actor, str(key)))
    if row:
        if row.digest != digest or row.generation != epoch:
            raise HTTPException(409, "Changed import")
    else:
        name = (
            Path(file.filename).stem[:60]
            + "-"
            + hashlib.sha256((actor + epoch + str(key)).encode()).hexdigest()[:20]
            + ".pdf"
        )
        row = HostImport(
            owner=actor, request_id=str(key), generation=epoch, digest=digest, filename=name
        )
        db.add(row)
        db.commit()
        check(db, user, actor, epoch)
        row = lookup(db, user, key)
    try:
        books = safe_join("books")
        assert_not_linked(books)
        books.mkdir(parents=True, exist_ok=True)
        if not safe_join(scope + "/" + row.filename).exists():
            save_upload(
                "books",
                row.filename,
                file.file,
                relative_dir="主持资料",
                max_bytes=MAX_UPLOAD_BYTES,
            )
    except (LibraryFSError, OSError) as exc:
        raise HTTPException(409, "Unable to store PDF") from exc
    return inspect_import(db, user, row)


@router.post("/hosting/imports/{key}/scan", openapi_extra=api_keys.EXCLUDED)
def scan_pdf(
    key: UUID,
    tasks: BackgroundTasks,
    actor: str,
    epoch: str,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ImportStatus:
    check(db, user, actor, epoch)
    result = inspect_import(db, user, lookup(db, user, key))
    db.commit()
    if result.state in ("waiting", "indexed") and not runner.scan_in_progress():
        tasks.add_task(runner.run_rescan_sync, scope_path=scope, metadata_mode="new")
    return result


class LinkInput(BaseModel):
    actor: str
    generation: str
    request_id: UUID
    expected_page: int | None = Field(default=None, ge=0)
    detach_revision: int | None = None
    kind: Literal["book", "module"]
    source_id: str = Field(min_length=1, max_length=128)
    page: int = Field(default=1, ge=1)
    digest: str


class Origin(BaseModel):
    kind: str
    source_id: str
    page: int
    title: str
    digest: str
    revised: bool = False
    shares: dict[str, str] = Field(default_factory=dict)
    linked_pages: dict[str, int] = Field(default_factory=dict)
    changed_for: list[str] = Field(default_factory=list)
    used_by: list[str] = Field(default_factory=list)
    summary: ModuleSummary | None = Field(default=None, exclude_if=lambda v: v is None)


def resolve(db, user, kind, key, page, *, preview=False):
    if kind == "module":
        from ...services.library_fs.protection import reserve

        try:
            found = (
                reserve(db)
                .execute(
                    "select body from library where owner=? and kind='modules' and id=?",
                    (user.id, key),
                )
                .fetchone()
            )
            doc = json.loads(found[0]) if found else None
            if not isinstance(doc, dict) or doc.get("id") != key:
                raise HTTPException(404, "Unavailable")
            return Origin(
                kind=kind,
                source_id=key,
                page=1,
                title=doc.get("title") or "未命名模组",
                summary=module_summary(key, doc) if preview else None,
                digest=hashlib.sha256(found[0].encode()).hexdigest(),
            )
        except (sqlite3.Error, LibraryFSError, ValueError) as exc:
            raise HTTPException(409, "Unavailable") from exc
    book = db.get(Book, key)
    if page < 1:
        raise HTTPException(422, "Invalid page")
    if (
        not book
        or not can_read_book(db, book, user)
        or book.is_missing
        or page > (book.page_count or 1)
    ):
        raise HTTPException(404, "Unavailable")
    try:
        path = safe_join(book.relative_path, must_exist=True)
        assert_not_linked(path)
        if path.resolve() != Path(book.filepath).resolve():
            raise HTTPException(409, "Changed")
        return Origin(kind=kind, source_id=key, page=page, title=book.title, digest=checksum(path))
    except (OSError, LibraryFSError) as exc:
        raise HTTPException(409, "Unavailable") from exc


def traced(db, user, key, pin, rev=0):
    from ...module_history import verified
    from ...services.library_fs.protection import reserve

    try:
        store = reserve(db)
        raw = store.execute(
            "select body from library where owner=? and kind='modules' and id=?", (user.id, key)
        ).fetchone()
        return bool(raw and verified(store, user.id, key, raw[0], pin, rev))
    except (sqlite3.Error, LibraryFSError, ValueError, TypeError, KeyError, AttributeError):
        return False


@router.get("/hosting/source", openapi_extra=api_keys.EXCLUDED)
def source(
    kind: Literal["book", "module"],
    key: str,
    page: int = 1,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Origin:
    account(db, user, True)
    item = resolve(db, user, kind, key, page, preview=True)
    if kind == "book":
        item.shares = {
            r.campaign_id: ("shared" if r.shares else r.visibility)
            for r in db.query(CampaignResource)
            .join(Campaign, Campaign.id == CampaignResource.campaign_id)
            .filter(
                CampaignResource.resource_type == "book",
                CampaignResource.resource_id == key,
                Campaign.owner_id == user.id,
                Campaign.is_gm_campaign.is_(False),
            )
            .all()
        }
    for cid, pin, position, active in (
        db.query(HostOrigin.campaign_id, HostOrigin.digest, HostOrigin.page, HostOrigin.active)
        .join(Campaign)
        .join(HostState, HostState.campaign_id == Campaign.id)
        .filter(
            HostOrigin.source_id == key,
            HostOrigin.kind == kind,
            Campaign.owner_id == user.id,
            HostState.owner == user.id,
            Campaign.is_gm_campaign.is_(False),
        )
    ):
        if pin and pin != item.digest:
            item.changed_for.append(cid)
            if kind != "module" or not traced(db, user, key, pin):
                continue
        if active and (kind != "book" or cid in item.shares):
            item.used_by.append(cid)
            item.linked_pages[cid] = position or 1
    return item


@router.get("/{campaign_id}/hosting/origins", openapi_extra=api_keys.EXCLUDED)
def origins(
    campaign_id: str, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
) -> list[Origin]:
    target(db, account(db, user, True).id, campaign_id)
    result = []
    for item in db.query(HostOrigin).filter_by(campaign_id=campaign_id, active=True):
        if (
            item.kind == "book"
            and not db.query(CampaignResource)
            .filter_by(campaign_id=campaign_id, resource_type=item.kind, resource_id=item.source_id)
            .first()
        ):
            continue
        try:
            current = resolve(db, user, item.kind, item.source_id, item.page or 1)
            if item.kind == "module":
                from ...models.hosting import HostSource

                link = db.get(HostSource, (campaign_id, item.source_id))
                if (
                    not link
                    or link.digest != item.digest
                    or not traced(db, user, item.source_id, item.digest, link.revision)
                ):
                    continue
                current.revised = item.digest != current.digest
            if item.digest == current.digest or current.revised:
                result.append(current)
        except HTTPException:
            continue
    return result


@router.post("/{campaign_id}/hosting/origins", openapi_extra=api_keys.EXCLUDED)
def attach(
    campaign_id: str,
    body: LinkInput,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Origin:
    from ...models.hosting import HostReceipt
    from ...services.campaigns.hosting import check_request

    check(db, user, body.actor, body.generation)
    c = target(db, user.id, campaign_id, True)
    payload = body.model_dump(mode="json")
    if body.expected_page is None:
        payload.pop("expected_page")
    old, fingerprint = check_request(db, user, payload, "source", campaign_id)
    source = resolve(db, user, body.kind, body.source_id, body.page)
    if source.digest != body.digest:
        raise HTTPException(409, "Changed source")
    if old:
        return source
    state = db.get(HostState, c.id)
    if not state:
        state = HostState(campaign_id=c.id, owner=user.id)
        db.add(state)
        db.flush()
    row = db.get(HostOrigin, (c.id, body.kind, body.source_id))
    if body.expected_page is not None:
        previous = (row.page or 1) if row and row.active else 0
        if previous != body.expected_page:
            raise HTTPException(409, "Recheck current source position")
    if body.detach_revision is not None:
        from ...models.hosting import HostSource

        linked = db.get(HostSource, (c.id, body.source_id))
        if (
            body.kind != "module"
            or state.revision != body.detach_revision
            or not linked
            or not row
            or not row.active
            or linked.digest != row.digest
            or not traced(db, user, body.source_id, row.digest, linked.revision)
        ):
            raise HTTPException(409, "Recheck relationship")
        row.active = False
        db.delete(linked)
        state.revision += 1
        db.add(
            HostReceipt(
                actor=user.id,
                request_id=str(body.request_id),
                campaign_id=c.id,
                action="detach",
                fingerprint=fingerprint,
            )
        )
        db.commit()
        return source
    if (
        row
        and (row.digest or body.kind == "module")
        and row.digest != source.digest
        and (body.kind != "module" or not traced(db, user, body.source_id, row.digest))
    ):
        raise HTTPException(409, "Changed source")
    if not row:
        row = HostOrigin(campaign_id=c.id, kind=body.kind, source_id=body.source_id)
        db.add(row)
    if not row.active or body.kind == "book":
        row.digest = source.digest
    row.page = body.page
    row.active = True
    if body.kind == "book":
        where = dict(campaign_id=c.id, resource_type="book", resource_id=body.source_id)
        existing = db.query(CampaignResource).filter_by(**where).first()
        if existing and (existing.visibility != "gm" or existing.shares):
            raise HTTPException(409, "Review existing shares")
        if not existing:
            db.add(
                CampaignResource(
                    **where,
                    visibility="gm",
                    gm_only=True,
                    shared=False,
                    sort_order=len(c.resources),
                )
            )
    else:
        from ...models.hosting import HostSource
        from ...services.library_fs.protection import reserve
        from ..table_data import revision

        prev = db.get(HostSource, (c.id, body.source_id))
        if prev and (
            prev.digest != row.digest
            or not traced(db, user, body.source_id, prev.digest, prev.revision)
        ):
            raise HTTPException(409, "Changed")
        if not prev:
            db.add(
                HostSource(
                    campaign_id=c.id,
                    module_id=body.source_id,
                    revision=revision(reserve(db), user.id),
                    digest=body.digest,
                )
            )
    state.revision += 1
    db.add(
        HostReceipt(
            actor=user.id,
            request_id=str(body.request_id),
            campaign_id=c.id,
            action="source",
            fingerprint=fingerprint,
        )
    )
    db.commit()
    return source
