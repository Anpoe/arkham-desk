"""Task metadata and private drafts live in the paired library, outside library sync."""

import hashlib
import json
import time
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Create(Strict):
    visual_only: bool = False
    text_only: bool = False
    visual_id: str = Field(default="",max_length=64)
    visual_service: str = Field(default="",max_length=128)
    visual_limit: int = Field(default=0,ge=0,le=1000)
    visual_pixels: int = Field(default=0,ge=0,le=2000000000)
    unified: bool = False
    rebuild: bool = False
    automatic: bool = False
    structured: bool = False
    allow_media: bool = False
    allow_map: bool = False
    extra_documents: list[str] = Field(default_factory=list, max_length=99)
    original_only: bool = False
    request_id: UUID
    module: str = Field(min_length=1, max_length=128)
    document: str = Field(min_length=1, max_length=128)
    revision: int = Field(ge=0)
    service: str = Field(min_length=1, max_length=100)
    max_requests: int = Field(ge=1, le=1000, strict=True)
    minutes: int = Field(ge=1, le=480, strict=True)


class Reread(Strict):
    index: int = Field(ge=0)
    reason: str = Field(min_length=1,max_length=500)


class Status(Strict):
    pass


class Receipt(Strict):
    request_id: UUID


class Continue(Receipt):
    offset: int = Field(ge=0, strict=True)


class Submit(Receipt):
    draft: str = Field(min_length=1, max_length=48000)


class Resolve(Receipt):
    outcome: Literal["charged", "not_sent"]


def encode(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def begin(db):
    db.execute("BEGIN IMMEDIATE")
    db.execute("""CREATE TABLE IF NOT EXISTS prep_tasks(
        owner TEXT, id TEXT, request TEXT, body TEXT NOT NULL,
        PRIMARY KEY(owner,id), UNIQUE(owner,request))""")
    db.execute("""CREATE TABLE IF NOT EXISTS prep_steps(
        task TEXT, request TEXT, start INTEGER, stop INTEGER, executor TEXT,
        outcome TEXT, draft TEXT, PRIMARY KEY(task,request))""")


def documents(module, spec):
    ids = [spec["document"], *spec.get("extra_documents", [])]
    if len(set(ids)) != len(ids) or any(not x or len(x) > 128 for x in ids):
        raise HTTPException(422, "请核对文档编号。")
    result = []
    for key in ids:
        matches = [
            d for d in module.get("documents") or [] if isinstance(d, dict) and d.get("id") == key
        ]
        if key == "@source" and module.get("source"):
            matches.append(dict(id=key, text=module["source"]))
        if (
            len(matches) != 1
            or not isinstance(matches[0].get("text"), str)
            or not matches[0]["text"].strip()
        ):
            raise HTTPException(409, "请核对所选模组原文。")
        result.append(matches[0])
    return result


def source(db, owner, spec):
    return "".join(d["text"] for d in documents(read_module(db, owner, spec), spec))


def source_hash(module, spec):
    return digest(
        encode(
            [
                [d["id"], d.get("first"), d.get("last"), digest(d["text"])]
                for d in documents(module, spec)
            ]
        )
    )


def create(db, owner, generation, revision, body, *, desktop=False, paired_images=False):
    spec = body.model_dump(mode="json")
    row = db.execute(
        "SELECT body FROM prep_tasks WHERE owner=? AND request=?", (owner, spec["request_id"])
    ).fetchone()
    # The original HTTP draft protocol is unchanged. Desktop retries must preserve
    # the original choice even when replaying a request from an older client.
    implicit = desktop and not body.automatic and "structured" not in body.model_fields_set
    if row:
        task = json.loads(row[0])
        if implicit:
            spec["structured"] = task["spec"].get("structured", False)
        if task.get("auto_visual") and not (body.visual_id or body.visual_service or body.visual_limit or body.visual_pixels):
            for k in ("visual_id", "visual_service", "visual_limit", "visual_pixels"):
                spec[k] = task["spec"][k]
        if Create.model_validate(task["spec"]).model_dump(mode="json") != spec:
            raise HTTPException(409, "请求编号已用于其他授权。")
        return task
    if implicit:
        spec["structured"] = read_module(db, owner, spec).get("system") in ("coc", "dnd")
    if body.unified and not (body.automatic or spec["structured"]):
        raise HTTPException(422, "完整备团需要 structured 或 automatic。")
    if body.extra_documents and not (body.automatic or spec["structured"]):
        raise HTTPException(422, "多份原文需要结构化备团。")
    if body.automatic and body.structured:
        raise HTTPException(422, "请选择一种执行方式。")
    if revision != body.revision:
        raise HTTPException(409, "备团库已变化，请刷新后核对来源。")
    if body.visual_only and not (body.visual_id and body.unified):
        raise HTTPException(422,"单独整理图片需要授权原件。")
    text = "" if body.visual_only else source(db, owner, spec)
    now = int(time.time())
    task = dict(
        id=str(uuid4()),
        draft_id=str(uuid4()),
        spec=spec,
        generation=generation,
        created=now,
        expires=now + body.minutes * 60,
        fingerprint=digest(text),
        size=len(text),
        offset=0,
        used=0,
        pending=None,
        last_success=None,
        state="active",
        executor=None,
    )
    if body.automatic or spec["structured"]:
        from . import prep_book, prep_media

        module = read_module(db, owner, spec)
        coverage=None
        if body.text_only and (body.visual_id or body.visual_only):
            raise HTTPException(422, "纯文字模式不能同时指定页像。")
        if desktop and body.unified and not body.automatic and not body.text_only and not body.visual_id and not body.extra_documents:
            from . import prep_visual as visual
            visual.schema(db)
            grants = [json.loads(raw) for raw, in db.execute(
                """SELECT body FROM prep_visual WHERE owner=? AND json_extract(body,'$.module')=?
                AND json_extract(body,'$.document')=? AND json_extract(body,'$.generation')=?
                AND json_extract(body,'$.grant.service')=? AND json_extract(body,'$.grant.expires')>?""",
                (owner, body.module, body.document, generation, body.service, now))]
            if len(grants) > 1:
                raise HTTPException(409, "有多个已授权页像，请用 visual_sources 选择对应 visual_id。")
            if grants and not (body.visual_service or body.visual_limit or body.visual_pixels):
                s = grants[0]
                spec.update(visual_id=s["id"], visual_service=body.service,
                            visual_limit=s["grant"]["limit"], visual_pixels=s["grant"]["pixels"])
                body = Create.model_validate(spec)
                task["auto_visual"] = True
        if body.visual_id:
            from . import prep_visual as visual
            visual.check(body.visual_limit and body.visual_pixels and body.visual_service and body.unified,"请确认图像范围与预算。")
            if not body.automatic:
                visual.check(body.visual_service==body.service)
            s=visual.source(db,owner,task)
            if desktop and paired_images:
                visual.check(not body.automatic and s.get("book_id") and body.visual_service==body.service,
                             "连接授权仅适用于本机书库和当前 MCP。",403)
                task["paired_images"] = True
            elif desktop:
                grant=s.get("grant",{})
                visual.check(grant.get("service")==body.visual_service and grant.get("expires",0)>now and body.visual_limit<=grant["limit"] and body.visual_pixels<=grant["pixels"],"请由 KP 在自主备团授权页像。",403)
                s.pop("grant");visual.save(db,owner,s)
            coverage={p["page"] for p in s["pages"]}
            task["owner_visual"]=owner
            if body.visual_only:
                task.update(progress=0,reused=0,segments=[],size=len(s["pages"]),stage="visual",module_hash=module_version(module))
            visual.initialize(db,owner,task)
        segments = []
        offset = 0
        for index, doc in enumerate([] if body.visual_only else documents(module, spec), 1):
            if coverage is not None:
                import re
                markers={int(n) for n in re.findall(r"(?m)^【第(\d+)页】",doc["text"])}
                missing=[p["page"] for p in s["pages"] if markers and p["page"] not in markers and p["text"].strip()]
                if missing:
                    raise HTTPException(409,"原文缺少 PDF 中可读的页，请核对或补入正文："+str(missing[:12]))
            for part in prep_book.segments(doc,coverage):
                segments.append(
                    dict(
                        part,
                        start=part["start"] + offset,
                        stop=part["stop"] + offset,
                        document=doc["id"],
                        number=index,
                        local=part["start"],
                    )
                )
            offset += len(doc["text"])
        if module.get("system") not in ("coc", "dnd"):
            raise HTTPException(409, "不支持该规则版本。")
        task.update(
            segments=segments,
            source_hash=None if body.visual_only else source_hash(module, spec),
            progress=task.get("progress",0),
            reused=0,
            module_hash=module_version(module),
            handoff_hash=prep_media.source_hash(module),
            system=module["system"],
        )
    if body.unified and not body.visual_only:
        from . import prep_stages
        if module.get("entries") and not body.rebuild:
            raise HTTPException(409,"已有条目，请按要求局部整理。明确要求重新备团才设 rebuild=true。")
        prep_stages.initialize(task)
        for (raw,) in db.execute("SELECT body FROM prep_tasks WHERE owner=?", (owner,)):
            old = json.loads(raw)
            if (not body.rebuild and old.get("definition") and old["spec"]["module"]==body.module
                    and old["generation"]==generation and old["state"]=="completed"
                    and old["source_hash"]==task["source_hash"] and old.get("stage")=="delivered"):
                raise HTTPException(409,"已有完整成果，请用 locate 查阅或局部修改。明确要求重备才设 rebuild=true。")
            if (old.get("definition") and old["spec"]["module"] == body.module
                    and old["state"] in ("active","paused") and old["expires"] > now
                    and old["generation"] == generation and old["source_hash"] == task["source_hash"]
                    and old["used"] < old["spec"]["max_requests"]):
                raise HTTPException(409, "已有完整备团任务，请继续或先取消 "+old["id"])
    db.execute(
        "INSERT INTO prep_tasks VALUES (?,?,?,?)",
        (owner, task["id"], spec["request_id"], encode(task)),
    )
    return task


def load(db, owner, task_id):
    row = db.execute(
        "SELECT body FROM prep_tasks WHERE owner=? AND id=?", (owner, str(task_id))
    ).fetchone()
    if not row:
        raise HTTPException(404, "找不到备团任务。")
    return json.loads(row[0])


def save(db, owner, task):
    db.execute(
        "UPDATE prep_tasks SET body=? WHERE owner=? AND id=?", (encode(task), owner, task["id"])
    )


def status(task, connected):
    state = task["state"]
    if state == "assembling" and not connected:
        state = "waiting"
    if state == "paused" and task["expires"] <= time.time():
        state = "expired"
    if state == "active":
        if time.time() >= task["expires"]:
            state = "expired"
        elif task["pending"]:
            state = "check_receipt"
        elif task["used"] >= task["spec"]["max_requests"]:
            state = "exhausted"
        elif not connected:
            state = "waiting"
    public = (
        "visual", "map_set_version", "id",
        "draft_id", "stage", "definition", "audit",
        "spec",
        "created",
        "expires",
        "fingerprint",
        "size",
        "offset",
        "used",
        "pending",
        "last_success",
        "executor",
        "progress",
        "reused",
        "card",
        "issue",
        "branch",
        "version",
    )
    result = {k: task[k] for k in public if k in task} | {"state": state}
    if "audit" in result:
        result["audit"] = {k:task["audit"][k] for k in ("cards","segments")}
    if task.get("definition"):
        result["total"] = task["size"]
        result["segments_count"] = len(task["segments"])
    elif task.get("segments"):
        result["total"] = len(task["segments"])
        if task["progress"] < len(task["segments"]):
            result["page"] = task["segments"][task["progress"]].get("page")
    return result


def control(db, task, action, body=None):
    if task.get("branch"):
        raise HTTPException(409, "已开团，请从存档继续。")
    if action == "cancel":
        task["state"] = "cancelled"
        return
    if action == "resolve":
        if task["pending"] != str(body.request_id):
            raise HTTPException(409, "请核对待处理的回执。")
        close_step(db, task, body.outcome, None)
        if body.outcome == "not_sent":
            task["used"] -= 1
        return
    if task["state"] in ("cancelled", "completed") or time.time() >= task["expires"]:
        raise HTTPException(409, "任务已结束或授权已过期。")
    if action == "pause":
        task["state"] = "paused"
    elif action == "resume":
        task["state"] = "active"


def close_step(db, task, outcome, draft):
    db.execute(
        "UPDATE prep_steps SET outcome=?,draft=? WHERE task=? AND request=?",
        (outcome, draft, task["id"], task["pending"]),
    )
    task["pending"] = None


def execute(db, owner, task, executor, body):
    if (
        task["executor"] != executor
        or task["state"] == "cancelled"
        or time.time() >= task["expires"]
    ):
        raise HTTPException(403, "备团授权已失效。")
    if task["spec"].get("visual_only") and not isinstance(body,Status):
        raise HTTPException(403,"仅授权整理图片。")
    if isinstance(body, Reread):
        from . import prep_stages
        if not task.get("definition") or task["state"] != "active":
            raise HTTPException(409,"仅在完整任务进行中回读。")
        info = prep_stages.material(db,task,body.index)
        module = read_module(db,owner,task["spec"])
        if source_hash(module,task["spec"])!=task["source_hash"]:
            raise HTTPException(409,"来源版本变化。")
        seg=task["segments"][body.index]
        return dict(**info,source=source(db,owner,task["spec"])[seg["start"]:seg["stop"]],
                    offset=task["offset"],pending=task["pending"])
    if isinstance(body, Status):
        return status(task, True)
    rid = str(body.request_id)
    step = db.execute(
        "SELECT start,stop,executor,outcome,draft FROM prep_steps WHERE task=? AND request=?",
        (task["id"], rid),
    ).fetchone()
    if type(body) is Receipt:
        if not step:
            raise HTTPException(404, "本任务没有此回执。")
        return dict(
            request_id=rid,
            start=step[0],
            stop=step[1],
            executor=step[2],
            outcome=step[3],
            draft=step[4],
        )
    if step and step[3] == "submitted" and isinstance(body, Submit) and body.draft == step[4]:
        return status(task, True)
    text = source(db, owner, task["spec"])
    if (
        task.get("source_hash")
        and source_hash(read_module(db, owner, task["spec"]), task["spec"]) != task["source_hash"]
    ):
        raise HTTPException(409, "来源版本已变化。")
    if digest(text) != task["fingerprint"]:
        raise HTTPException(409, "原文已修改，请重新核对授权。")
    if isinstance(body, Continue):
        if step:
            raise HTTPException(409, "请求已登记，请核对回执，勿重复发送。")
        if task.get("visual",{}).get("work"):
            raise HTTPException(409,"请先完成图像检查，使用 visual_claim。")
        if status(task, True)["state"] != "active" or body.offset != task["offset"]:
            raise HTTPException(409, "请核对任务状态、断点与待确认回执。")
        stop = min(body.offset + 8000, len(text))
        if task.get("definition"):
            stop = body.offset + 1
        elif task.get("segments"):
            stop = task["segments"][task["progress"]]["stop"]
        db.execute(
            "INSERT INTO prep_steps VALUES (?,?,?,?,?,'pending',NULL)",
            (task["id"], rid, body.offset, stop, executor),
        )
        task["used"] += 1
        task["pending"] = rid
        if task.get("definition"):
            from . import prep_stages
            return dict(request_id=rid, start=body.offset, stop=stop, **prep_stages.packet(db, task, text))
        return dict(request_id=rid, start=body.offset, stop=stop, source=text[body.offset : stop])
    if not step or task["pending"] != rid or step[2] != executor:
        raise HTTPException(409, "请求不匹配，请核对回执。")
    if task.get("definition") and task["state"]!="active":
        raise HTTPException(409,"任务已暂停。")
    close_step(db, task, "submitted", body.draft)
    task.update(offset=step[1], last_success=rid)
    if task["offset"] == task["size"]:
        task["state"] = "completed"
    return status(task, True)


def read_module(db, owner, spec):
    row = db.execute(
        "SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?",
        (owner, spec["module"]),
    ).fetchone()
    if not row:
        raise HTTPException(409, "找不到所选模组。")
    return json.loads(row[0])


def module_version(module):
    return digest(encode([module.get(k) for k in ("system", "title", "entries", "mapVersion")]))
