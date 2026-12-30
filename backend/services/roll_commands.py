"""Owner-scoped random table operations for both MCP transports."""
from contextlib import closing
import json
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL

from fastapi import HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from . import random_tables


class Command(BaseModel):
    """随机表。list 按用途检索；read 取正文；validate 校验；preview 试抽。save 新建或按 version 更新，
    delete 按 version 删除。copy_to_module 按 revision 复制到目标条目。draw 私密暗掷，history 查最近 30 次。
    写入传外层 request，重试保持参数和 request 不变。表格正文用 | D100 | 结果 | 说明 | 和逐行点数范围。"""
    model_config = ConfigDict(extra="forbid")
    operation: Literal["list", "read", "validate", "preview", "save", "delete",
                       "copy_to_module", "draw", "history"] = "list"
    table_id: str = Field(default="", max_length=200, description="通用表 UUID 或示例 ID。另存为时作为来源并省略 version。")
    module: str = Field(default="", max_length=200, description="备团模组 ID。复制时为目标模组。")
    entry_id: str = Field(default="", max_length=200, description="模组随机表条目 ID。复制到已有条目只替换正文。")
    scene_id: str = Field(default="", max_length=200, description="列出该场景双向关联的随机表。")
    revision: int | None = Field(default=None, ge=0, le=9007199254740991, description="复制到模组必填当前资料版本。")
    campaign_id: str = Field(default="", max_length=128, description="战役暗掷、历史必填。桌面端可列出战役已关联的模组表。")
    version: int | None = Field(default=None, ge=1, le=9007199254740991, description="更新或删除通用表必填。")
    name: str | None = Field(default=None, min_length=1, max_length=200)
    text: str | None = Field(default=None, min_length=1, max_length=64000, description="新建、编辑或试抽的 Markdown 原文。")
    category: str | None = Field(default=None, min_length=1, max_length=40)
    search: str = Field(default="", max_length=200)
    offset: int = Field(default=0, ge=0, le=10000000)


def require(ok, message):
    if not ok:
        raise HTTPException(422, message)


def catalog():
    path = Path(__file__).resolve().parents[2] / "frontend/src/views/table/rollCatalog.json"
    return json.loads(path.read_text(encoding="utf8"))


def module_rows(module, scene):
    entries = module.get("entries", [])
    links = {link["to"] for row in entries if row.get("id") == scene
             for link in row.get("links") or []}
    for entry in entries:
        if entry.get("kind") != "随机表" or not entry.get("id"):
            continue
        if scene and entry["id"] not in links and not any(
                link["to"] == scene for link in entry.get("links") or []):
            continue
        yield dict(module=module["id"], entry_id=entry["id"], name=entry["name"],
                   text=entry.get("text", ""), category="模组", page=entry.get("page"),
                   links=entry.get("links") or [], source=module.get("title") or module["id"])


def modules(user, cmd, desktop):
    from .. import config
    from ..routers import table_data

    if cmd.campaign_id:
        require(desktop, "读取战役关联版本请使用本机工作台。")
        from ..routers.campaigns.stage import read_stage
        with config.SessionLocal() as db:
            stage = read_stage(cmd.campaign_id, Response(), user, db)
            return [m.model_dump() for m in stage.modules if not cmd.module or m.id == cmd.module], {
                "unavailable": stage.unavailable}
    require(cmd.module, "请指定 module 或 campaign_id。")
    with closing(table_data.connect()) as db:
        db.execute("BEGIN")
        row = db.execute("SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?",
                         (user.id, cmd.module)).fetchone()
        require(row, "找不到可访问的模组。")
        return [dict(json.loads(row[0]), id=cmd.module)], {"revision": table_data.revision(db, user.id)}


def copy_entry(user, cmd, sheet):
    from .desk_party import scene_library
    from .desk_protocol import SceneLibrary, SaveEntries, Entry
    require(cmd.module and cmd.revision is not None, "请提供目标 module 和 revision。")
    key = cmd.entry_id or str(uuid4())
    old = scene_library(user, SceneLibrary(module=cmd.module, entry_id=key))["entry"]
    require(not old or old["kind"] == "随机表", "不能覆盖其他类型的条目。")
    entry = Entry(id=key, name=old["name"] if old else cmd.name or sheet["name"],
                  kind="随机表", text=sheet["text"])
    return scene_library(user, SaveEntries(module=cmd.module, revision=cmd.revision, entries=[entry]))


def execute(user, cmd, request=None, *, desktop=False):
    from ..routers import roll_tables as api

    op = cmd.operation
    if op in ("save", "delete", "copy_to_module", "draw"):
        require(request and request.strip(), "写入需要唯一 request。")
    if op in ("draw", "history"):
        require(cmd.campaign_id, "请提供 campaign_id。")
        from .. import config
        from .campaigns.hosting import target
        with config.SessionLocal() as db:
            campaign = target(db, user.id, cmd.campaign_id, writing=op == "draw")
            require(not campaign.is_gm_campaign, "仅限个人战役。")
    if op == "history":
        return {"history": api.library(cmd.campaign_id, user)["history"]}
    shared = catalog()
    tables = [dict(t, source="示例") for t in shared["examples"]]
    tables.extend(dict(t, source="通用") for t in api.library("", user)["tables"])
    extra = {}
    if op == "list":
        if cmd.module or cmd.scene_id or cmd.campaign_id:
            docs, extra = modules(user, cmd, desktop)
            local = [row for m in docs for row in module_rows(m, cmd.scene_id)]
            tables = local if cmd.module or cmd.scene_id else local + tables
        items = [{k:v for k,v in t.items() if k != "text"} for t in tables
                 if (not cmd.category or t["category"] == cmd.category)
                 and cmd.search.casefold() in " ".join([t["name"], t["category"], t["source"]]).casefold()]
        return dict(categories=shared["categories"], total=len(items),
                    rows=items[cmd.offset:cmd.offset+40], **extra)

    sheet = None
    if cmd.table_id:
        require(op == "copy_to_module" or not (cmd.module or cmd.entry_id), "请选择唯一来源。")
        sheet = next((t for t in tables if t["id"] == cmd.table_id), None)
        require(sheet, "随机表不存在或不可访问。")
    elif cmd.entry_id and op != "copy_to_module":
        require(cmd.module, "模组条目需要 module。")
        docs, extra = modules(user, cmd, desktop)
        sheet = next((r for m in docs for r in module_rows(m, cmd.scene_id)
                      if r["entry_id"] == cmd.entry_id), None)
        require(sheet, "没有匹配的模组随机表。")
    if op == "read":
        require(sheet, "请选择随机表。")
        return {**sheet, **extra}
    if op == "copy_to_module":
        require(sheet, "请指定要复制的通用表或示例 table_id。")
        return copy_entry(user, cmd, sheet)
    if op in ("save", "delete"):
        if op == "delete" or cmd.version is not None:
            require(cmd.table_id and sheet and sheet.get("version") and cmd.version,
                    "修改或删除需要已有通用表的 table_id 和 version。")
        data = dict(sheet or {})
        for field in ("name", "category", "text"):
            if getattr(cmd, field) is not None:
                data[field] = getattr(cmd, field)
        require(data.get("name") and data.get("text"), "新建需要 name 和 text。")
        category = data.get("category", "其他")
        if category == "模组" and not cmd.category:
            category = "其他"
        require(category in shared["categories"], "请使用 list 返回的分类。")
        key = UUID(cmd.table_id) if cmd.version else uuid5(NAMESPACE_URL, f"arkham:sheet:{user.id}:{request}")
        edit = api.Edit(id=key, name=data["name"], text=data["text"], category=category,
                        version=cmd.version or 0, remove=op == "delete")
        return dict(id=str(key), removed=edit.remove, **api.save(edit, user))

    text = cmd.text if cmd.text is not None else (sheet or {}).get("text")
    require(text, "请提供 text 或选择一张表。")
    if op == "validate":
        try:
            formula, rows = random_tables.parse(text)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return dict(formula=formula, rows=len(rows))
    if op == "draw":
        require(sheet and cmd.text is None, "正式抽取需选择已保存的表，临时正文请用 preview。")
    sheet = sheet or {}
    source = sheet.get("source", "")
    if sheet.get("page"):
        source += " · p." + str(sheet["page"])
    return api.execute(api.Roll(name=sheet.get("name") or "试抽", text=text, source=source,
                                campaign=cmd.campaign_id if op == "draw" else "",
                                request=uuid5(NAMESPACE_URL, "arkham:draw:"+request) if request else uuid4()), user)
