"""Admin-only map preparation. The player host only receives Board.view()."""

import base64
from contextlib import closing
import io
import json
import os
from typing import Literal
import httpx
from fastapi import APIRouter, Depends, HTTPException, Response, Request
from pydantic import BaseModel, Field, ValidationError

from ..auth import CurrentUser, require_admin
from ..services import atlas
from .. import api_keys

router = APIRouter()


class Prepare(BaseModel):
    module: str = Field(min_length=1, max_length=128)
    action: Literal["prepare", "load", "save", "vision", "blank"]
    version: str = Field(default="", max_length=64)
    source: str = Field(default="", max_length=128)
    draft: dict | None = None
    plan: atlas.Plan | None = None
    background: bool = False


def metadata(user, source):
    from ..config import SessionLocal
    from .maps.core import get_map, get_map_authoring

    if not source or source.startswith("draft-"):
        return None
    with SessionLocal() as db:
        item = get_map(source, user, db)
        sibling = next(
            (
                v["id"]
                for v in item.get("variants", [])
                if v.get("kind") == "universal-vtt"
                or (v.get("filename") or "").lower().endswith((".uvtt", ".dd2vtt"))
            ),
            None,
        )
        return get_map_authoring(sibling or source, user, db)


@router.post("/exploration", openapi_extra=api_keys.EXCLUDED)
async def prepare(body: Prepare, response: Response, user: CurrentUser = Depends(require_admin)):
    from .table_data import connect
    from starlette.concurrency import run_in_threadpool

    api_keys.assert_session(user)
    response.headers["Cache-Control"] = "private, no-store"
    with closing(connect()) as db:
        row = db.execute(
            "SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?",
            (user.id, body.module),
        ).fetchone()
        module = body.draft if body.draft is not None else json.loads(row[0]) if row else None
        previous = atlas.load(db, user.id, body.module, body.version)
    if body.action == "load":
        if not previous:
            raise HTTPException(404, "地图版本不存在")
        return dict(version=body.version, plan=previous)
    if module is None or module.get("id") != body.module:
        raise HTTPException(409, "请先保存当前模组")
    plan = body.plan
    if body.action == "blank":
        plan = atlas.Plan(
            start="entry",
            rooms=[
                atlas.Room(id="entry", name="入口", points=atlas.rectangle(0, 0), inferred=True)
            ],
        )
    elif body.action != "save":
        maps = [
            a
            for k in ("resources", "assets")
            for a in module.get(k) or []
            if isinstance(a, dict) and a.get("kind") == "map"
        ]
        source = body.source or (maps[0].get("id") if maps else "")
        if source and not any(a.get("id") == source for a in maps):
            raise HTTPException(403, "地图不在当前模组中")
        try:
            meta = await run_in_threadpool(metadata, user, source)
        except (HTTPException, OSError, ValueError):
            if not body.background:
                raise HTTPException(422, "无法读取地图，请核对关联文件。") from None
            meta = None
        if source:
            # Geometry belongs to this sheet, never infer its rooms from unrelated
            # chapters or the whole adventure. Keep text-only sketches separate.
            if not meta:
                if body.background:
                    return dict(version=None)
                raise HTTPException(422, "请先归档底图，再编辑地图。")
            module = {"entries": [], "system": module.get("system")}
        fingerprint = atlas.digest(
            [module.get(k) for k in ("entries", "documents", "source", "system")] + [source, meta]
        )
        if (
            previous
            and previous.fingerprint == fingerprint
            and (body.action == "prepare" or previous.analyzed)
        ):
            return dict(
                version=body.version,
                reused=True,
                **({} if body.background else dict(plan=previous)),
            )
        hints = []
        if source and body.action == "vision":
            from .table_media import identify, Vision
            from ..config import SessionLocal

            with SessionLocal() as session:
                result = await identify(
                    Vision(asset=source, context="地图区域分析", deep=True, layout=True),
                    user,
                    session,
                )
                hints = result.get("rooms", [])
        try:
            plan = await run_in_threadpool(atlas.build, module, meta, hints)
        except (ValidationError, ValueError, TypeError, KeyError, AttributeError, IndexError):
            raise HTTPException(422, "无法核对空间结构，已保留旧版。") from None
        if source and plan and not hints and all(r.inferred for r in plan.rooms):
            if body.background:
                return dict(version=None)
            plan.notes.append("底图没有封闭的 VTT 房间，请在图上重绘入口范围。")
        if plan:
            plan.fingerprint = fingerprint
            plan.analyzed = body.action == "vision"
            if source and not meta:
                plan.notes.append("底图尚未归档，暂用简图")
    if not plan:
        return dict(version=None)
    issues = plan.issues()
    if issues and body.action == "save":
        raise HTTPException(422, " · ".join(issues[:4]))
    if issues and body.background:
        raise HTTPException(422, "地图连接需要主持核对，已保留旧版。")
    if len(plan.model_dump_json()) > 1000000:
        raise HTTPException(413, "地图过大，请分区处理。")
    with closing(connect()) as db, db:
        version = atlas.save(db, user.id, body.module, plan)
    return dict(version=version, **({} if body.background else dict(plan=plan, issues=issues)))


class Paint(BaseModel):
    prompt: str = Field(min_length=1, max_length=240)
    approved: Literal[True]


@router.post("/exploration/paint", openapi_extra=api_keys.EXCLUDED)
async def paint(body: Paint, response: Response, user: CurrentUser = Depends(require_admin)):
    from .table import resolve_model, read_model
    from PIL import Image

    api_keys.assert_session(user)
    response.headers["Cache-Control"] = "private, no-store"
    cfg = resolve_model(read_model("vision"))
    model = os.environ.get("ARKHAM_MAP_IMAGE_MODEL")
    if not model or not cfg.get("baseUrl"):
        raise HTTPException(409, "未配置绘图服务，已保留原图。")
    try:
        async with httpx.AsyncClient(timeout=45) as client:
            r = await client.post(
                cfg["baseUrl"] + "/images/generations",
                headers={"Authorization": "Bearer " + cfg["apiKey"]} if cfg.get("apiKey") else {},
                json=dict(
                    model=model,
                    n=1,
                    prompt="Seamless overhead floor material only, no writing or structures. "
                    + body.prompt,
                ),
            )
            r.raise_for_status()
            encoded = r.json()["data"][0]["b64_json"]
            if len(encoded) > 16000000:
                raise ValueError
            with Image.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as image:
                if image.width * image.height > 16000000:
                    raise ValueError
                # Synthesize a floor swatch from small fragments. A generated wall, legend
                # or doorway cannot replace a structural primitive or a player label.
                rgb = image.convert("RGB").resize((128, 128))
                tile = Image.new("RGB", (64, 64))
                for n in range(64):
                    k = (n * 73 + 31) % 256
                    x, y = (k % 16) * 8, (k // 16) * 8
                    tile.paste(rgb.crop((x, y, x + 8, y + 8)), (n % 8 * 8, n // 8 * 8))
                out = io.BytesIO()
                tile.save(out, format="PNG")
                return {"tile": base64.b64encode(out.getvalue()).decode(), "texture": []}
    except (
        ValueError,
        IndexError,
        KeyError,
        TypeError,
        OSError,
        httpx.HTTPError,
        Image.DecompressionBombError,
    ):
        raise HTTPException(502, "绘图失败或超时，已保留原图。") from None


class Material(BaseModel):
    branch: str = Field(min_length=1, max_length=128)
    art: str = Field(pattern="^[0-9a-f]{32}$")
    approved: Literal[True] | None = None


def material_slot(owner, body, result=None):
    from .table_data import connect
    from ..services import keeper_store

    with closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        keeper_store.schema(db)
        row = db.execute(
            "SELECT state FROM keeper_history WHERE owner=? AND branch=? ORDER BY position DESC LIMIT 1",
            (owner, body.branch),
        ).fetchone()
        state = json.loads(row[0]).get("exploration", {}) if row else {}
        room = next((r for r, k in state.get("art", {}).items() if k == body.art), None)
        if (
            not room
            or (result is None and state["tokens"]["pc"] != room)
            or room in state["styles"]
        ):
            raise HTTPException(409, "临时地点已变更。")
        key = owner, body.branch, state["version"], body.art
        if result is not None:
            if key != result[0]:
                raise HTTPException(409, "地图版本已变更。")
            db.execute(
                "INSERT OR IGNORE INTO exploration_material VALUES(?,?,?,?,?)", (*key, result[1])
            )
        tile = db.execute(
            "SELECT tile FROM exploration_material WHERE owner=? AND branch=? AND version=? AND art=?",
            key,
        ).fetchone()
        return key, tile[0] if tile else None


_drawing = set()


@router.post("/exploration/material", openapi_extra=api_keys.EXCLUDED)
async def material(
    body: Material, response: Response, request: Request, user: CurrentUser = Depends(require_admin)
):
    api_keys.assert_session(user)
    response.headers["Cache-Control"] = "private, no-store"
    return await material_for_user(body, response, user, request.is_disconnected)


async def material_for_user(body, response, user, disconnected):
    from starlette.concurrency import run_in_threadpool

    key, tile = await run_in_threadpool(material_slot, user.id, body)
    if tile or not body.approved:
        return dict(
            tile=tile, enabled=bool(os.environ.get("ARKHAM_MAP_IMAGE_MODEL")), busy=key in _drawing
        )
    if key in _drawing:
        raise HTTPException(409, "正在绘制，请稍后查看。")
    _drawing.add(key)
    try:
        # Recheck after taking the slot in case another request just completed.
        _, tile = await run_in_threadpool(material_slot, user.id, body)
        if not tile:
            data = await paint(Paint(prompt="水彩石砖地面", approved=True), response, user)
            if await disconnected():
                raise HTTPException(409, "已取消补绘。")
            _, tile = await run_in_threadpool(material_slot, user.id, body, (key, data["tile"]))
        return dict(tile=tile)
    finally:
        _drawing.discard(key)
