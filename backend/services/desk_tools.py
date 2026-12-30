"""Desktop-owner operations. Never accept a URL, credentials or a local file path."""
import asyncio
import base64
from contextlib import closing
import hashlib
import json
import re
from uuid import uuid4

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder

from .. import config
from . import desk_protocol as protocol, prop_art

LIMIT = 32 * 1024 * 1024


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def store(desk, name, payload, offset=0):
    old = desk.files.get(name, b"")
    if len(old) != offset:
        raise HTTPException(409, f"请从字节 {len(old)} 继续。")
    if sum(map(len, desk.files.values())) + len(payload) > LIMIT or (
            len(desk.files) >= 32 and name not in desk.files):
        raise HTTPException(413, "暂存区已满，请释放文件。")
    desk.files[name] = old + payload
    return dict(file=name, size=len(desk.files[name]))


def staging(desk, cmd):
    if not re.fullmatch(r"[\w. ()-]+", cmd.name) or cmd.name in (".", ".."):
        raise HTTPException(422, "仅接受文件名。")
    if cmd.action == "discard":
        desk.files.pop(cmd.name, None)
        return dict(discarded=True)
    if cmd.action == "append":
        return store(desk, cmd.name, base64.b64decode(cmd.data, validate=True), cmd.offset)
    data = desk.files[cmd.name]
    chunk = data[cmd.offset:cmd.offset+48000]
    return dict(data=base64.b64encode(chunk).decode(), offset=cmd.offset+len(chunk), size=len(data))


def staged_json(desk, name, inline):
    if not name:
        return inline
    if inline is not None or name not in desk.files:
        raise HTTPException(422,"请仅指定一个有效的暂存文件。")
    try:
        return json.loads(desk.files[name])
    except (ValueError,RecursionError):
        raise HTTPException(422,"暂存文件需要有效的 JSON。") from None


def edit_geometry(doc, edits):
    from copy import deepcopy

    data = deepcopy(doc["data"] or {})
    data.setdefault("pixels_per_grid", doc["grid"].get("cell_px") or 0)
    for step, edit in enumerate(edits, 1):
        key, index = edit.layer, edit.index
        error = HTTPException(422, f"第 {step} 步 {key} 的操作、索引或值无效。")
        if (edit.op == "remove") != (edit.value is None):
            raise error
        if key in ("environment", "pixels_per_grid", "grid_offset"):
            if edit.op != "set" or index is not None:
                raise error
            data[key] = edit.value
            continue
        layer = data.setdefault(key, [])
        if edit.op == "add" and index is None:
            layer.append(edit.value)
        elif index is None or index >= len(layer):
            raise error
        elif edit.op == "replace":
            layer[index] = edit.value
        elif edit.op == "remove":
            layer.pop(index)
        else:
            raise error
    if not isinstance(data["pixels_per_grid"], (float, int)) or data["pixels_per_grid"] <= 0:
        raise HTTPException(422, "请先设置正数 pixels_per_grid。")
    data.pop("version", None)
    return data


def vtt(desk, cmd):
    from ..routers.maps import core
    from .campaigns.hosting import lock_writes
    partial = cmd.action in ("patch", "preview")
    if partial != bool(cmd.edits) or (partial and (cmd.data is not None or cmd.data_file)):
        raise HTTPException(422, "patch 和 preview 仅接受非空 edits，完整文档请用 save。")
    if cmd.action == "schema":
        return core.VttAuthoringUpdate.model_json_schema()
    with config.SessionLocal() as db:
        if cmd.action == "export":
            result = core.export_map_uvtt(cmd.map_id, desk.user, db)
            return store(desk, uuid4().hex+".uvtt", result.body)
        if cmd.action in ("save", "patch"):
            lock_writes(db)
        doc = core.get_map_authoring(cmd.map_id, desk.user, db)
        if partial or cmd.action == "save":
            if cmd.revision != digest(doc):
                raise HTTPException(409, "地图已更新，请重读后合并修改。")
            data = edit_geometry(doc, cmd.edits) if partial else staged_json(desk, cmd.data_file, cmd.data)
            payload = core.VttAuthoringUpdate.model_validate(dict(data=data), extra="forbid" if partial else None)
            from ..models import GenericMap
            if cmd.action != "preview" and db.get_bind().dialect.name != "sqlite":
                db.query(GenericMap).filter_by(id=cmd.map_id).with_for_update().one()
                db.expire_all()
                if digest(core.get_map_authoring(cmd.map_id, desk.user, db)) != cmd.revision:
                    raise HTTPException(409, "地图已更新，请重读。")
            normalized = core.normalize_vtt_data(payload.data.model_dump() if payload.data else None)
            if bool(normalized) == cmd.clear:
                raise HTTPException(422, "清空地图需 clear=true 且不提供几何。")
            if cmd.action == "preview":
                return dict(saved=False, revision=cmd.revision, **core.doc_counts(normalized))
            core.update_map_authoring(cmd.map_id, payload, desk.user, db)
            doc = core.get_map_authoring(cmd.map_id, desk.user, db)
        revision = digest(doc)
        data = json.dumps(doc.get("data"),ensure_ascii=False).encode()
        if len(data)>96000:
            file = store(desk,uuid4().hex+".json",data)
            return dict(map={k:v for k,v in doc.items() if k!="data"},revision=revision,
                        data_file=file["file"],size=file["size"])
        return dict(map=doc, revision=revision)


def artwork(desk, cmd):
    from ..routers import table_data, table_host, table_media
    user = desk.user

    def check(actor):
        import time
        from .host_mcp import pairs
        table_host.validate_session(actor)
        if pairs.get(desk.id) is not desk or time.monotonic() >= desk.expires:
            raise HTTPException(409, "连接已结束。")

    def work(action, **kw):
        return prop_art.work(prop_art.ArtCommand(module=cmd.module, action=action, **kw),
                             user, table_data.connect, check)

    archive = cmd.action in ("import", "archive") or cmd.archive
    if archive:
        if not cmd.entry or cmd.action not in ("generate","retry","archive","import"):
            raise HTTPException(422, "归档需指定目标条目。")
        with closing(table_data.connect()) as db:
            db.execute("BEGIN")
            module = prop_art.load(db, user.id, "modules", cmd.module)
            if module.get("prepared") or table_data.revision(db, user.id) != cmd.revision or db.execute(
                """SELECT 1 FROM library WHERE owner=? AND kind='sessions'
                AND json_extract(body,'$.moduleId')=? AND json_extract(body,'$.hostPending') IS NOT NULL""",
                (user.id, cmd.module)).fetchone():
                raise HTTPException(409, "请等回合完成并核对普通模组版本。")
        entry = next((e for e in module.get("entries",[]) if e.get("id")==cmd.entry),None)
        if not entry:
            raise HTTPException(422, "条目不存在。")
        if cmd.action != "import" and not any(
            r["key"]==cmd.key and any(a["id"]==cmd.entry for a in r["refs"]) for r in work("status")["items"]
        ):
            raise HTTPException(422, "配图与条目不匹配。")
    if cmd.action not in ("import", "archive"):
        result = work(cmd.action, key=cmd.key, version=cmd.version, scope=cmd.scope,
                      limit=cmd.limit, includeWorld=cmd.includeWorld)
        if not archive or result.get("status") != "ready":
            return result
    if cmd.action == "import":
        data = desk.files.get(cmd.file)
        if not data or len(data)>12000000:
            raise HTTPException(422, "请先暂存不超过 12 MB 的 PNG。")
        crop = base64.b64encode(data).decode()
    else:
        target = next((r for r in work("status")["items"] if r["key"]==cmd.key), {})
        version = cmd.version if cmd.action=="archive" and cmd.version else target.get("active")
        if not version:
            raise HTTPException(409, "请先生成或选择图片版本。")
        crop = work("read", key=cmd.key, version=version)["src"].split(",",1)[1]
    check(user)
    with config.SessionLocal() as session:
        item = table_media.art(table_media.Art(moduleId=cmd.module, title=module["title"],
                               category=cmd.category, page=entry.get("page") or 1, crop=crop), user, session)
    item.update(prepArtwork=True, entryId=cmd.entry, title=cmd.title or entry["name"], public=False)
    draft = item["id"]
    try:
        for existing in module.get("assets") or []:
            if existing.get("digest")==item["digest"]:
                if existing.get("entryId") != cmd.entry:
                    raise HTTPException(409, "图片已归档，请按素材编号关联到新方案。")
                return dict(revision=cmd.revision, asset=existing, reused=True)
        module["assets"] = [*(module.get("assets") or []), item]
        result = table_data.change(table_data.Change(kind="modules", id=cmd.module,
                                   revision=cmd.revision, value=module), user)
        return dict(revision=result["revision"], asset=dict(item, **result["art"][draft]))
    finally:
        table_media.discard([draft], user)


async def execute(desk, cmd):
    if desk.user.role != "admin" or not desk.user.session_id or desk.user.is_api_key:
        raise HTTPException(403, "请登录本机管理员账号。")
    if isinstance(cmd, protocol.Table):
        from .desk_table import execute as table_action
        return await table_action(desk, cmd)
    if isinstance(cmd, protocol.Manage):
        from .desk_manage import manage
        return await manage(desk, cmd)
    if isinstance(cmd, protocol.Staging):
        return staging(desk, cmd)
    handler = vtt if isinstance(cmd, protocol.Vtt) else artwork
    return jsonable_encoder(await asyncio.to_thread(handler, desk, cmd))
