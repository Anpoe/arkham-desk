"""Hold both SQLite writer reservations until the destructive transaction settles."""

import sqlite3
from ...module_history import references
from typing import Any, Sequence
from sqlalchemy import event
from sqlalchemy.orm import Session
from ...config import paths
from ...models import Book, GenericMap, CampaignResource, WikiPage
from ...models.hosting import HostOrigin
from .constants import LibraryFSError


def denied() -> LibraryFSError:
    return LibraryFSError("资料仍被引用或引用范围无法核清。", code="conflict")


def reserve(db: Session, *, allow_unused=False):
    from ..pairing import existing, path_for, Unverified

    if db.get_bind().dialect.name != "sqlite":
        raise denied()
    connection = db.connection()
    if not connection.connection.driver_connection.in_transaction:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
    store = db.info.get("origin_guard")
    if store is not None:
        return store
    try:
        pair = connection.exec_driver_sql("SELECT token, used FROM host_pair WHERE id=1").fetchone()
        store = existing(path_for(paths.DB_PATH), pair)
        if store is None:
            if allow_unused:
                return None
            raise denied()
        store.execute("PRAGMA busy_timeout=100")
        store.execute("BEGIN IMMEDIATE")
    except (OSError, sqlite3.Error, Unverified) as exc:
        if store is not None:
            store.close()
        raise denied() from exc
    db.info["origin_guard"] = store
    if not db.info.get("origin_listener"):
        event.listen(db, "after_transaction_end", release)
        db.info["origin_listener"] = True
    return store


def release(db: Session, transaction: Any) -> None:
    if transaction.parent is None and (store := db.info.pop("origin_guard", None)) is not None:
        store.close()


def protect(db: Session, model: Any, ids: Sequence[str]) -> None:
    if not ids or model not in (Book, GenericMap):
        return
    kind = "book" if model is Book else "map"
    try:
        store = reserve(db, allow_unused=True)
        from ...models.hosting import HostReceipt

        replaced = set()
        used = {}
        for actor, cid, req, result in db.query(
            HostReceipt.actor, HostReceipt.campaign_id, HostReceipt.request_id, HostReceipt.result
        ).filter_by(action="proposal"):
            if not result or result.get("status") not in ("applied","partial"):
                continue
            effect=result.get("effect") or {}
            if effect.get("replaces"):
                replaced.add((actor,cid,effect["replaces"]))
            citation=effect.get("citation")
            if citation and citation["resource_kind"]==kind:
                used[actor,cid,req]=citation["resource"]
        if any(key in ids for req,key in used.items() if req not in replaced):
            raise denied()
        if model is Book:
            for (result,) in db.query(HostReceipt.result).filter_by(action="create"):
                if any(
                    book["source_id"] in ids for book in (result or {}).get("required_books", [])
                ):
                    raise denied()
        for key in ids:
            if (
                db.query(CampaignResource).filter_by(resource_type=kind, resource_id=key).first()
                or db.query(HostOrigin).filter_by(kind=kind, source_id=key).first()
            ):
                raise denied()
            from .rehome import _EMBED_COLUMNS

            if db.query(WikiPage).filter(WikiPage.map_id == key).first() or any(
                db.query(entity).filter(getattr(entity, col).contains(key)).first()
                for entity, col in _EMBED_COLUMNS
            ):
                raise denied()
            row = db.get(model, key)
            if not row or store is not None and references(store, key, row.relative_path):
                raise denied()
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise denied() from exc


def protect_path(db: Session, relative: str) -> None:
    """Modules may name a path before the first scan has made a book row."""
    if relative.split("/", 1)[0] not in {"books", "maps", "gallery", "armory"}:
        return
    try:
        store = reserve(db, allow_unused=True)
        if store is None:
            return
        if references(store, relative):
            raise denied()
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise denied() from exc
