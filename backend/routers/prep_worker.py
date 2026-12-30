"""Desktop background preparation. No request is replayed after losing its receipt."""

import asyncio
from contextlib import closing
import logging
import time
from uuid import uuid4

from fastapi import HTTPException

from ..services import prep_book as book, prep_tasks as tasks, prep_media, prep_stages
from . import table, table_data, table_host

workers = {}


def provider(feature="prep"):
    cfg = table.resolve_model(table.read_model(feature))
    endpoint = cfg.get("baseUrl", "")
    model = cfg.get("model", "")
    from urllib.parse import urlsplit

    parsed = urlsplit(endpoint)
    if (
        parsed.username is not None
        or parsed.query
        or parsed.fragment
        or parsed.scheme not in ("https", "http")
        or not parsed.hostname
    ):
        raise HTTPException(409, "请在模型设置中核对不含凭据的服务地址。")
    if not model or not endpoint:
        raise HTTPException(409, "请先在全局设置中配置备团模型。")
    return dict(
        service=tasks.digest(tasks.encode([endpoint, model])), endpoint=endpoint, model=model
    ), cfg


def validate(db, user, task):
    table_host.validate_session(user)
    module = tasks.read_module(db, user.id, task["spec"])
    text = "" if task["spec"].get("visual_only") else tasks.source(db, user.id, task["spec"])
    if (
        task["generation"] != table_data.scope(user)["generation"]
        or tasks.module_version(module) != task["module_hash"]
        or ("handoff_hash" in task and prep_media.source_hash(module) != task["handoff_hash"])
        or tasks.digest(text) != task["fingerprint"]
        or (
            task.get("source_hash")
            and tasks.source_hash(module, task["spec"]) != task["source_hash"]
        )
    ):
        raise HTTPException(409, "模组或原文已变化，请重新备团。")
    return module, text


def schema(db):
    db.execute(
        "CREATE TABLE IF NOT EXISTS prep_cache(owner TEXT, key TEXT, draft TEXT, PRIMARY KEY(owner,key))"
    )
    db.execute(
        "CREATE TABLE IF NOT EXISTS prep_books(owner TEXT, task TEXT, version TEXT, book TEXT, PRIMARY KEY(owner,task))"
    )


def cache_key(task, segment):
    return tasks.digest(
        tasks.encode(
            [
                "book-5-world",
                task["spec"]["automatic"],
                task["spec"]["service"],
                task["system"],
                segment["hash"],
            ]
        )
    )


def store_segment(db, user, task, seg, chapter):
    raw = chapter.model_dump_json()
    db.execute(
        "INSERT OR REPLACE INTO prep_cache VALUES (?,?,?)", (user.id, cache_key(task, seg), raw)
    )
    task["progress"] += 1
    task["offset"] = seg["stop"]
    if task["progress"] == len(task["segments"]):
        task["state"] = "assembling"


def finish(db, user, task, module, *, parts=None, archive=None):
    legacy = parts is None
    parts = [] if legacy else parts
    for seg in task["segments"] if legacy else ():
        row = db.execute(
            "SELECT draft FROM prep_steps WHERE task=? AND start=? AND outcome='submitted'",
            (task["id"], seg["start"]),
        ).fetchone()
        parts.append((seg, book.Chapter.model_validate_json(row[0])))
    compiled = book.assemble(
        task["system"],
        parts,
        [] if task["spec"].get("original_only") else module.get("entries") or [],
    )
    aliases = {} if task["spec"].get("original_only") else prep_media.bind_entries(module, compiled)
    from ..services import atlas

    original = (
        atlas.load(db, user.id, task["spec"]["module"], module.get("mapVersion"))
        if task["spec"].get("allow_map") and not task["spec"].get("original_only")
        else None
    )
    if original:
        for room in original.rooms:
            if room.entry:
                room.entry = aliases.get(room.entry, "")
    text = tasks.source(db, user.id, task["spec"])
    unified=archive is not None
    text_plan=atlas.from_chapters(parts,text) if not unified or any(ch.sites for _,ch in parts) else None
    if unified and text_plan:
        from ..services import prep_quality
        if not prep_quality.connected(text_plan):
            task["audit"]["warnings"].append("地点未形成可连通的探索路线，保留地点资料，未生成文字地图。")
            text_plan = None
    plan=original or text_plan
    if unified and plan:
        from ..services import prep_maps
        if prep_maps.exercise(plan)["errors"] or any(d.uncertain for d in plan.links) or (not original and plan.notes):
            plan=None
        elif not original:
            plan=prep_maps.safe_plan(plan)
    if not unified and task["spec"].get("allow_map") and not original:
        from .table_maps import metadata

        source = next(
            (
                a["id"]
                for key in ("resources", "assets")
                for a in module.get(key) or []
                if isinstance(a, dict) and a.get("kind") == "map" and a.get("id")
            ),
            None,
        )
        if source:
            try:
                base = atlas.build({"source": text}, metadata(user, source))
                if base and (not plan or (base.walls and not plan.links)):
                    plan = base
            except (HTTPException, OSError, ValueError):
                pass  # Deleted original: retain the evidence-bound text plan.
    if plan and not plan.issues():
        compiled["mapVersion"] = atlas.save(db, user.id, task["draft_id"], plan)
        compiled["card"]["mapReady"] = True
    if task["spec"].get("allow_media"):
        public = prep_media.collect(module)
        compiled["public"] = public
        compiled["media"].extend(prep_media.manifest(public))
        if public["assets"] or public["resources"]:
            compiled["card"]["materials"] = (
                "图文与音频"
                if public["assets"] and public["resources"]
                else "图文"
                if public["assets"]
                else "文字与音频"
            )
    prep_media.attach(
        compiled, module, task, aliases, module.get("mapVersion") if original else None
    )
    if archive is not None:
        from ..services import prep_quality
        if task["system"] == "dnd" and not task["spec"].get("original_only"):
            compiled["catalog"] = prep_quality.catalog(archive, task["audit"]["warnings"])
            prep_quality.enrich(archive, compiled["catalog"])
        prep_stages.bind(compiled,archive)
        if task.get("visual"):
            from ..services import prep_visual
            compiled["visualRevision"]=tasks.digest(tasks.encode(prep_visual.load(db,user.id,task["id"])["assets"]))
        if task["audit"]["issues"]:
            compiled["card"]["blockers"].append("备团复核存在未解决问题")
        task["audit"]["simulation"]=prep_stages.exercise(compiled)
        task["audit"]["toolResults"]=dict(
            资料=len(archive), 方案草稿=task["audit"]["plans"], 地图=bool(compiled["card"].get("mapReady")),
            遭遇=sum(c["kind"]=="遭遇" for c in archive),
            展示=len(compiled["media"]), 日程=sum(bool(e.get("detail",{}).get("plan")) for e in compiled["entries"]),
            随机表=sum(c["kind"]=="随机表" for c in archive))
        from ..services import prep_maps
        prep_maps.compile_set(db,user,task,module,compiled,aliases,text_plan)
    task.update(
        state="completed", card=compiled["card"], version=tasks.digest(tasks.encode(compiled))
    )
    db.execute(
        "INSERT OR REPLACE INTO prep_books VALUES (?,?,?,?)",
        (user.id, task["id"], task["version"], tasks.encode(compiled)),
    )


def reuse(db, user, task):
    schema(db)
    if task.get("definition") or task["spec"].get("visual_only"):
        return
    while task["progress"] < len(task["segments"]):
        seg = task["segments"][task["progress"]]
        hit = db.execute(
            "SELECT draft FROM prep_cache WHERE owner=? AND key=?",
            (user.id, cache_key(task, seg)),
        ).fetchone()
        if not hit:
            break
        rid = str(uuid4())
        db.execute(
            "INSERT INTO prep_steps VALUES (?,?,?,?,?,'submitted',?)",
            (task["id"], rid, seg["start"], seg["stop"], "cache", hit[0]),
        )
        task.update(last_success=rid, reused=task["reused"] + 1)
        store_segment(db, user, task, seg, book.Chapter.model_validate_json(hit[0]))


def reserve(user, key, executor):
    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        task = tasks.load(db, user.id, key)
        if (
            task["executor"] != executor
            or task["state"] not in ("active", "assembling")
            or task["pending"]
        ):
            return
        if task["expires"] <= time.time() and task["state"] != "assembling":
            return
        module, text = validate(db, user, task)
        reuse(db, user, task)
        output = None
        if not task.get("definition") and task["progress"] == len(task["segments"]):
            finish(db, user, task, module)
        elif task["used"] < task["spec"]["max_requests"]:
            info, cfg = provider()
            if task["spec"]["service"] != info["service"]:
                raise HTTPException(409, "模型服务已变化，请重新授权。")
            rid = uuid4()
            result = tasks.execute(
                db, user.id, task, executor, tasks.Continue(request_id=rid, offset=task["offset"])
            )
            if task.get("repair") == task["offset"]:
                result["repair"] = True
                result["instructions"] = result.get("instructions", book.PROMPT) + "\n上次未通过 · " + task.get("repair_reason", "")
            output = (result, task["system"], cfg, task["expires"])
        tasks.save(db, user.id, task)
        return output


def commit(user, key, executor, part, chapter):
    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        task = tasks.load(db, user.id, key)
        if (
            task["executor"] != executor
            or task["pending"] != part["request_id"]
            or task["state"] == "cancelled"
        ):
            return False
        validate(db, user, task)
        try:
            if task.get("definition"):
                prep_stages.verify(db, task, chapter, part["source"],user.id)
            else:
                book.verify(chapter, part["source"], task["system"])
            body = tasks.Submit(request_id=part["request_id"], draft=chapter.model_dump_json(by_alias=True, exclude_unset=True) if task.get("definition") else chapter.model_dump_json())
        except ValueError as exc:
            from pydantic import ValidationError
            task["repair_reason"] = ("、".join(".".join(map(str, e["loc"])) for e in exc.errors()[:4])
                                     if isinstance(exc, ValidationError) else str(exc)[:180])
            tasks.close_step(db, task, "invalid", None)
            if (
                task["state"] == "active"
                and task.get("repair") != task["offset"]
                and task["used"] < task["spec"]["max_requests"]
            ):
                task["repair"] = task["offset"]
                tasks.save(db, user.id, task)
                return True
            task.update(state="paused", issue="引文、规则或数值未通过核对，请继续重试。")
            tasks.save(db, user.id, task)
            return False
        tasks.execute(db, user.id, task, executor, body)
        if task.get("definition"):
            prep_stages.advance(db, user, task, tasks.read_module(db, user.id, task["spec"]))
        else:
            store_segment(db, user, task, task["segments"][task["progress"]], chapter)
        if task["state"] == "assembling":
            finish(db, user, task, tasks.read_module(db, user.id, task["spec"]))
        tasks.save(db, user.id, task)
        return True


def interrupted(user, key, executor):
    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        task = tasks.load(db, user.id, key)
        if task["executor"] != executor or task["state"] == "cancelled":
            return
        if task.get("visual",{}).get("work"):
            task.update(state="paused",issue="图像处理未完成。请核对视觉服务、额度及账单后再继续，重试可能再次计费。")
        elif task["pending"]:
            task["issue"] = "请求未确认，请核对模型服务回执。"
        else:
            task.update(state="paused", issue="无法继续，请核对来源、模型配置及登录状态。")
        tasks.save(db, user.id, task)


async def process(user, key, executor):
    try:
        from ..services import prep_visual
        while visual := await asyncio.to_thread(prep_visual.automatic_step,user,key,executor):
            if visual is not True:
                answer=await prep_visual.recognize(visual[2],visual[3])
                await asyncio.to_thread(prep_visual.automatic_commit,user,key,executor,visual,answer)
        while part_config := await asyncio.to_thread(reserve, user, key, executor):
            part, system, cfg, deadline = part_config
            request = table.ParseRequest(
                module=table.Module(id=key, title="备团", system=system, entries=[]),
                prompts={},
                text=part["source"] or part["instructions"],
            )
            async with asyncio.timeout(max(0, deadline - time.time())):
                chapter = await table.ask(
                    request,
                    part.get("instructions", book.PROMPT)
                    + (
                        "上一次证据或规则检查未通过，请逐字复核 quote 和事件条件，只保留可证实的数值。"
                        if part.get("repair")
                        else ""
                    ),
                    (dict(schema=part["schema"], source=part["source"], context=part["context"])
                     if "stage" in part else dict(schema=book.Chapter.model_json_schema(), source=part["source"])),
                    prep_stages.STAGES[part["stage"]][0] if "stage" in part else book.Chapter,
                    approved_config=cfg,
                )
            if not await asyncio.to_thread(commit, user, key, executor, part, chapter):
                break
    except Exception as exc:
        logging.getLogger("grimoire.prep").warning(
            "Background preparation interrupted: %s", type(exc).__name__
        )
        await asyncio.to_thread(interrupted, user, key, executor)
    finally:
        if workers.get(key) is asyncio.current_task():
            workers.pop(key, None)


def start(user, task):
    key = task["id"]
    if key not in workers:
        workers[key] = asyncio.create_task(process(user, key, task["executor"]))


async def shutdown():
    active = list(workers.values())
    for worker in active:
        worker.cancel()
    await asyncio.gather(*active, return_exceptions=True)
