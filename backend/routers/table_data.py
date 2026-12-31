"""Per-admin private game library. Compare revisions before replacing individual documents."""

import hashlib
import json
from pathlib import Path
from uuid import UUID
from .. import api_keys
import sqlite3
from contextlib import closing
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import CurrentUser, require_admin
from backend.config import paths
from backend.services import keeper_store
from . import table_maps, roll_tables, table_world
from .table_media import commit_art, recycle_art, expire_drafts

router = APIRouter(prefix="/table", tags=["table"])
router.include_router(table_maps.router)
router.include_router(roll_tables.router)
router.include_router(table_world.router)


class Change(BaseModel):
    chapters: list[dict] | None = None
    removeStory: str | None = Field(default=None, min_length=1, max_length=200)
    revision: int = Field(ge=0)
    kind: Literal["modules", "sessions", "settings"]
    id: str = Field(min_length=1, max_length=128)
    cleanup: bool = False
    value: dict | None
    actor: str | None = None
    generation: UUID | None = None
    request_id: UUID | None = None


def connect(create=True):
    from ..services.pairing import open_library, Unverified

    try:
        return open_library(paths.DB_PATH, create)
    except (Unverified, OSError, sqlite3.Error) as exc:
        raise HTTPException(409, "无法确认配套备团库，请核对或成套恢复。") from exc


def revision(db, owner):
    row = db.execute("SELECT rev FROM revisions WHERE owner=?", (owner,)).fetchone()
    return row[0] if row else 0


def scope(user):
    try:
        with closing(
            sqlite3.connect(Path(paths.DB_PATH).resolve().as_uri() + "?mode=ro", uri=True)
        ) as main:
            row = main.execute("SELECT generation FROM host_generation WHERE id=1").fetchone()
            if row:
                return dict(actor=user.id, generation=row[0], receipt_version=1)
    except (OSError, sqlite3.Error) as exc:
        raise HTTPException(409, "Cannot check library scope") from exc
    raise HTTPException(409, "Missing recovery generation")


def identity(item, user):
    api_keys.assert_session(user)
    if (
        not item.request_id
        or item.actor != user.id
        or str(item.generation) != scope(user)["generation"]
    ):
        raise HTTPException(409, "Recheck account or recovery generation")
    payload = item.model_dump(mode="json")
    if item.removeStory is None:
        payload.pop("removeStory", None)  # Preserve existing request fingerprints.
    body = json.dumps(payload, sort_keys=True, allow_nan=False)
    return (
        user.id,
        str(item.generation),
        str(item.request_id),
        hashlib.sha256(body.encode()).hexdigest(),
    )


def receipt(db, key):
    if not db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='save_receipts'"
    ).fetchone():
        return None
    row = db.execute(
        "SELECT fingerprint,result FROM save_receipts WHERE owner=? AND generation=? AND request_id=?",
        key[:3],
    ).fetchone()
    if not row:
        return None
    if row[0] != key[3]:
        raise HTTPException(409, "Changed request")
    return json.loads(row[1])


class Verification(BaseModel):
    status: Literal["absent", "applied"]
    request_id: str
    current_revision: int
    revision: int | None
    art: dict


@router.post("/library/verify", openapi_extra=api_keys.EXCLUDED)
def verify(item: Change, user: CurrentUser = Depends(require_admin)) -> Verification:
    key = identity(item, user)
    store = connect(False)
    found = None
    current = 0
    if store is not None:
        with closing(store) as db:
            db.execute("BEGIN")
            current = revision(db, user.id)
            found = receipt(db, key)
    return Verification(
        status="applied" if found else "absent",
        request_id=key[2],
        current_revision=current,
        revision=found["revision"] if found else None,
        art=found["art"] if found else {},
    )


@router.get("/library")
def library(user: CurrentUser = Depends(require_admin)):
    expire_drafts(user.id)
    info = scope(user)
    store = connect(False)
    if store is None:
        return {**info, "modules": [], "sessions": [], "settings": {}, "revision": 0}
    with closing(store) as db:
        db.execute("BEGIN")
        data = {
            **info,
            "modules": [],
            "sessions": [],
            "settings": {},
            "revision": revision(db, user.id),
        }
        for kind, body in db.execute(
            "SELECT kind, body FROM library WHERE owner=? ORDER BY rowid DESC", (user.id,)
        ):
            if kind == "settings":
                data[kind] = json.loads(body)
            else:
                document = json.loads(body)
                if kind == "sessions" and isinstance(document.get("turns"), list):
                    for turn in document["turns"]:
                        if isinstance(turn, dict):
                            turn.pop("_origin", None)
                data[kind].append(document)
        restore_art(data["modules"])
        return data


def restore_art(modules):
    """Resolve stale scanner IDs only for identical imported files in the same section."""
    from ..config import SessionLocal
    from ..models import GenericMap

    assets = [
        a
        for m in modules
        for a in m.get("assets") or []
        if a.get("digest") and a.get("kind") in ("map", "gallery")
    ]
    if not assets:
        return
    with SessionLocal() as session:
        rows = (
            session.query(GenericMap)
            .filter(
                GenericMap.is_missing.is_(False),
                GenericMap.content_hash.in_({a["digest"] for a in assets}),
            )
            .all()
        )
        for a in assets:
            prefix = "maps/备团/" if a["kind"] == "map" else "gallery/备团/"
            matches = [
                r
                for r in rows
                if r.content_hash == a["digest"] and (r.relative_path or "").startswith(prefix)
            ]
            if len(matches) == 1 and matches[0].id != a["id"]:
                a["id"] = matches[0].id
                a.pop("thumb", None)
            if a["kind"] == "map" and a.get("title", "").startswith("CG · 第"):
                a["title"] = "地图" + a["title"][2:]


@router.put("/library")
def change(item: Change, user: CurrentUser = Depends(require_admin)):
    return persist(item, user)


def persist(item, user, mark=None, *, reviewed=False):
    if item.kind == "settings" and item.id != "preferences":
        raise HTTPException(422, "无效的跑团设置标识。")
    if (
        item.kind == "sessions"
        and item.value is not None
        and not isinstance(item.value.get("moduleId"), str)
    ):
        raise HTTPException(422, "缺少有效的模组编号。")
    tracked = bool(item.model_fields_set & {"actor", "generation", "request_id"})
    request = identity(item, user) if tracked else None
    with closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if request:
            prior = receipt(db, request)
            if prior:
                return prior
        if revision(db, user.id) != item.revision:
            raise HTTPException(409, "其他窗口已更新跑团数据，请保留本地内容后刷新。")
        if mark:
            mark(db)
        pins = []
        if item.kind == "modules":
            from backend.config import SessionLocal
            from backend.models.hosting import HostSource, HostOrigin, HostState

            with SessionLocal() as main:
                pins = [
                    (r.digest, r.revision)
                    for r in main.query(HostSource)
                    .join(HostState)
                    .filter(HostSource.module_id == item.id, HostState.owner == user.id)
                ]
                pins.extend(
                    (r.digest, 0)
                    for r in main.query(HostOrigin)
                    .join(HostState, HostState.campaign_id == HostOrigin.campaign_id)
                    .filter(
                        HostOrigin.kind == "module",
                        HostOrigin.source_id == item.id,
                        HostState.owner == user.id,
                    )
                )
            if pins and item.value is None:
                raise HTTPException(409, "战役历史仍指向该原本，已保留。")
        key = (user.id, item.kind, item.id)
        updates = {}
        if item.removeStory:
            if (item.kind != "settings" or item.id != "preferences" or item.value is None or item.chapters
                    or any(s["id"] == item.removeStory for s in item.value.get("stories", []))):
                raise HTTPException(422, "请同时移除指定故事集。")
            detach_story(db, user.id, item.removeStory)
        if item.chapters:
            if item.kind != "settings" or not item.value:
                raise HTTPException(422, "分章需同时保存战役。")
            campaigns = {
                s["id"]
                for s in item.value.get("stories", [])
                if isinstance(s, dict) and s.get("campaign") and isinstance(s.get("id"), str)
            }
            for chapter in item.chapters:
                cid = chapter.get("id")
                if (
                    not isinstance(cid, str)
                    or not 1 <= len(cid) <= 128
                    or not isinstance(chapter.get("storyId"), str)
                    or chapter["storyId"] not in campaigns
                ):
                    raise HTTPException(422, "章节或战役编号无效。")
                try:
                    db.execute(
                        "INSERT INTO library VALUES (?, 'modules', ?, ?)",
                        (user.id, cid, json.dumps(chapter, ensure_ascii=False)),
                    )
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
            old = db.execute(
                "SELECT body FROM library WHERE owner=? AND kind=? AND id=?", key
            ).fetchone()
            db.execute("DELETE FROM library WHERE owner=? AND kind=? AND id=?", key)
            if item.kind == "sessions":
                keeper_store.remove(db, user.id, item.id)
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='host_bindings'").fetchone():
                    db.execute("DELETE FROM host_bindings WHERE owner=? AND branch=?", (user.id, item.id))
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='exploration_pins'").fetchone():
                    db.execute("DELETE FROM exploration_pins WHERE owner=? AND branch=?", (user.id,item.id))
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='prop_budget'").fetchone():
                if item.kind == "modules":
                    db.execute("DELETE FROM prop_images WHERE owner=? AND module=?", (user.id,item.id))
                    db.execute("DELETE FROM prop_budget WHERE owner=? AND module=?", (user.id,item.id))
                    db.execute("DELETE FROM prop_pins WHERE owner=? AND module=?", (user.id,item.id))
                elif item.kind == "sessions":
                    db.execute("DELETE FROM prop_pins WHERE owner=? AND branch=?", (user.id,item.id))
            if old and item.kind == "modules" and item.cleanup:
                recycle_art(db, user.id, json.loads(old[0]))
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
            if item.kind == "sessions":
                from ..services.campaigns.turns import stamp

                from ..services import atlas

                atlas.pin(db,user.id,document)
                stamp(db, user.id, document, item.revision + 1)
                if keeper_store.exists(db):
                    keeper_store.saved(db, user.id, document, scope(user)["generation"])
            if item.kind == "modules":
                if keeper_store.exists(db):
                    db.execute("UPDATE keeper_pending SET answer=NULL,state=NULL WHERE owner=? AND module=?",
                               (user.id, item.id))
                if not reviewed and not mark:
                    from ..services.prep_fidelity import preserve
                    preserve(db,user,document)
                updates = commit_art(db, user.id, document)
            body = json.dumps(document, ensure_ascii=False)
            if pins:
                from backend.module_history import record

                try:
                    record(db, user.id, item.id, item.revision, body, pins)
                except (KeyError, ValueError, TypeError, AttributeError) as exc:
                    raise HTTPException(409, "无法核对原本或条目身份，已保留旧版。") from exc
            db.execute("INSERT OR REPLACE INTO library VALUES (?,?,?,?)", (*key, body))
        db.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)", (user.id, item.revision + 1))
        result = {"revision": item.revision + 1, "art": updates}
        if request:
            result["request_id"] = request[2]
            save_receipt(db, request, result)
    if item.kind == "sessions":
        from ..services import table_events
        table_events.notify((user.id, item.id))
    return result


def save_receipt(db, request, result):
    db.execute("""CREATE TABLE IF NOT EXISTS save_receipts(
       owner TEXT, generation TEXT, request_id TEXT, fingerprint TEXT NOT NULL,result TEXT NOT NULL,
       PRIMARY KEY(owner,generation,request_id))""")
    db.execute(
        "INSERT INTO save_receipts VALUES(?,?,?,?,?)", (*request, json.dumps(result))
    )


def detach_story(db, owner, sid):
    db.execute("""UPDATE library SET body=json_remove(body,'$.storyId')
                  WHERE owner=? AND kind='modules' AND json_extract(body,'$.storyId')=?""", (owner, sid))


def save_story(item, user):
    """One revision for the collection and its existing modules, scoped to this owner."""
    request = identity(item, user)
    cmd = item.value["story"]
    with closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        previous = receipt(db, request)
        if previous:
            return previous
        if revision(db, user.id) != item.revision:
            raise HTTPException(409, "资料库已变化，请重新查询故事集。")
        row = db.execute("SELECT body FROM library WHERE owner=? AND kind='settings' AND id='preferences'",
                         (user.id,)).fetchone()
        settings = json.loads(row[0]) if row else {}
        stories = settings.setdefault("stories", [])
        story = next((s for s in stories if s["id"] == cmd["story_id"]), None)
        if cmd["story_id"] and (not story or story.get("campaign")):
            raise HTTPException(404, "找不到故事集。")
        if cmd["action"] == "delete":
            if not story:
                raise HTTPException(404, "找不到故事集。")
            stories.remove(story)
            detach_story(db, user.id, story["id"])
            db.execute("UPDATE library SET body=? WHERE owner=? AND kind='settings' AND id='preferences'",
                       (json.dumps(settings, ensure_ascii=False), user.id))
            db.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)", (user.id, item.revision+1))
            result = dict(story_id=story["id"], deleted=True, revision=item.revision+1, request_id=request[2])
            save_receipt(db, request, result)
            return result
        if any(s != story and s["name"].strip() == cmd["name"] for s in stories):
            raise HTTPException(409, "故事集名称重复。")
        if not story:
            from uuid import uuid4
            story = {"id": str(uuid4())}
            stories.append(story)
        sid, order = story["id"], cmd["modules"]
        wanted = set(order)
        if len(order) != len(wanted):
            raise HTTPException(422, "成员重复。")
        rows = db.execute("SELECT id,json_extract(body,'$.storyId') FROM library WHERE owner=? AND kind='modules'",
                          (user.id,)).fetchall()
        if not wanted.issubset({mid for mid, parent in rows if not parent or parent == sid}):
            raise HTTPException(409, "成员不存在或已在其他故事集中。")
        for mid, parent in rows:
            if (parent == sid) == (mid in wanted):
                continue
            if mid in wanted:
                db.execute("UPDATE library SET body=json_set(body,'$.storyId',?) WHERE owner=? AND kind='modules' AND id=?",
                           (sid, user.id, mid))
            else:
                db.execute("UPDATE library SET body=json_remove(body,'$.storyId') WHERE owner=? AND kind='modules' AND id=?",
                           (user.id, mid))
        if (story.get("resume") or {}).get("id") not in wanted:
            story.pop("resume", None)
        story.update(name=cmd["name"], order=order)
        db.execute("INSERT OR REPLACE INTO library VALUES (?, 'settings','preferences',?)",
                   (user.id, json.dumps(settings, ensure_ascii=False)))
        db.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)", (user.id, item.revision+1))
        result = dict(story_id=sid, name=story["name"], modules=order, revision=item.revision+1, request_id=request[2])
        save_receipt(db, request, result)
        return result
