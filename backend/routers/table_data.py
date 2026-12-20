"""Per-admin private game library. Compare revisions before replacing individual documents."""

import json
import sqlite3
import threading
from contextlib import closing
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import CurrentUser, require_admin
from backend.config import paths
from .table_media import commit_art, recycle_art, expire_drafts

router = APIRouter(prefix="/table", tags=["table"])


class Change(BaseModel):
    chapters: list[dict] | None = None
    revision: int = Field(ge=0)
    kind: Literal["modules", "sessions", "settings"]
    id: str = Field(min_length=1, max_length=128)
    cleanup: bool = False
    value: dict | None


_INITIALIZED_PATHS: set[Path] = set()
_INIT_LOCK = threading.Lock()


def connect():
    db_path = Path(paths.DB_PATH).with_name("table.sqlite3").resolve()
    db = sqlite3.connect(db_path, timeout=15.0)
    db.execute("PRAGMA busy_timeout=15000")
    with _INIT_LOCK:
        if db_path in _INITIALIZED_PATHS:
            return db
        db.execute("PRAGMA journal_mode=WAL")
        db.execute(
            "CREATE TABLE IF NOT EXISTS library(owner TEXT, kind TEXT, id TEXT, body TEXT, PRIMARY KEY(owner, kind, id))"
        )
        db.execute("CREATE TABLE IF NOT EXISTS managed_art(id TEXT PRIMARY KEY,owner TEXT,digest TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS revisions(owner TEXT PRIMARY KEY, rev INTEGER)")
        db.commit()
        _INITIALIZED_PATHS.add(db_path)
    return db


def revision(db, owner):
    row = db.execute("SELECT rev FROM revisions WHERE owner=?", (owner,)).fetchone()
    return row[0] if row else 0


@router.get("/library")
def library(user: CurrentUser = Depends(require_admin)):
    expire_drafts(user.id)
    with closing(connect()) as db:
        db.execute("BEGIN")
        data = {"modules": [], "sessions": [], "settings": {}, "revision": revision(db, user.id)}
        for kind, body in db.execute(
            "SELECT kind, body FROM library WHERE owner=? ORDER BY rowid DESC", (user.id,)
        ):
            if kind == "settings":
                data[kind] = json.loads(body)
            else:
                data[kind].append(json.loads(body))
        restore_art(data["modules"])
        return data


def restore_art(modules):
    """Resolve stale scanner IDs only for identical imported files in the same section."""
    from ..config import SessionLocal
    from ..models import GenericMap
    assets = [a for m in modules for a in m.get("assets") or []
              if a.get("digest") and a.get("kind") in ("map", "gallery")]
    if not assets:
        return
    with SessionLocal() as session:
        rows = session.query(GenericMap).filter(
            GenericMap.is_missing.is_(False),
            GenericMap.content_hash.in_({a["digest"] for a in assets}),
        ).all()
        for a in assets:
            prefix = "maps/备团/" if a["kind"] == "map" else "gallery/备团/"
            matches = [r for r in rows if r.content_hash == a["digest"]
                       and (r.relative_path or "").startswith(prefix)]
            if len(matches) == 1 and matches[0].id != a["id"]:
                a["id"] = matches[0].id
                a.pop("thumb", None)
            if a["kind"] == "map" and a.get("title","").startswith("CG · 第"):
                a["title"] = "地图" + a["title"][2:]


@router.put("/library")
def change(item: Change, user: CurrentUser = Depends(require_admin)):
    if item.kind == "settings" and item.id != "preferences":
        raise HTTPException(422, "无效的跑团设置标识。")
    if (
        item.kind == "sessions"
        and item.value is not None
        and not isinstance(item.value.get("moduleId"), str)
    ):
        raise HTTPException(422, "缺少有效的模组编号。")
    with closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if revision(db, user.id) != item.revision:
            raise HTTPException(409, "其他窗口已更新跑团数据，请保留本地内容后刷新。")
        key = (user.id, item.kind, item.id)
        updates = {}
        if item.chapters:
            if item.kind != "settings" or not item.value:
                raise HTTPException(422, "分章需同时保存战役。")
            campaigns = {s["id"] for s in item.value.get("stories", [])
                         if isinstance(s, dict) and s.get("campaign") and isinstance(s.get("id"), str)}
            for chapter in item.chapters:
                cid = chapter.get("id")
                if (not isinstance(cid, str) or not 1 <= len(cid) <= 128
                        or not isinstance(chapter.get("storyId"), str) or chapter["storyId"] not in campaigns):
                    raise HTTPException(422, "章节或战役编号无效。")
                try:
                    db.execute("INSERT INTO library VALUES (?, 'modules', ?, ?)",
                               (user.id, cid, json.dumps(chapter, ensure_ascii=False)))
                except sqlite3.IntegrityError:
                    raise HTTPException(409, "章节编号冲突，未保存本次分章。") from None
        if item.value is None:
            if (
                item.kind == "modules"
                and db.execute(
                    "SELECT 1 FROM library WHERE owner=? AND kind='sessions' AND json_extract(body,'$.moduleId')=?",
                    (user.id, item.id),
                ).fetchone()
            ):
                raise HTTPException(409, "该模组仍有关联存档。")
            old = db.execute("SELECT body FROM library WHERE owner=? AND kind=? AND id=?", key).fetchone()
            db.execute("DELETE FROM library WHERE owner=? AND kind=? AND id=?", key)
            if old and item.kind == "modules" and item.cleanup:
                recycle_art(db,user.id,json.loads(old[0]))
        else:
            if (
                item.kind == "sessions"
                and not db.execute(
                    "SELECT 1 FROM library WHERE owner=? AND kind='modules' AND id=?",
                    (user.id, item.value.get("moduleId")),
                ).fetchone()
            ):
                raise HTTPException(422, "找不到存档关联的模组。")
            document = item.value if item.kind == "settings" else {**item.value, "id": item.id}
            if item.kind=="modules":
                updates=commit_art(db,user.id,document)
            body = json.dumps(document, ensure_ascii=False)
            db.execute("INSERT OR REPLACE INTO library VALUES (?,?,?,?)", (*key, body))
        db.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)", (user.id, item.revision + 1))
        return {"revision": item.revision + 1, "art":updates}
