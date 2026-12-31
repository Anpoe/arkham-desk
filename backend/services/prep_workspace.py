"""Desktop owner actions. Private task connections never receive module editing authority."""

from contextlib import closing
import json
from typing import Literal
from uuid import UUID, uuid4
import time

from fastapi import HTTPException
from pydantic import Field

from . import prep_tasks as tasks, prep_stages, prep_flow
from .desk_protocol import Entry, Name
from .prep_contract import Templates, contract, validate_entries


class Locate(tasks.Strict):
    module: Name
    system: Literal["coc", "dnd"] | None = None
    fingerprint: Name | None = None


class ImportBook(tasks.Strict):
    book_id: Name
    first: int = Field(default=1, ge=1)
    last: int | None = Field(default=None, ge=1)
    pages: list[int] | None = Field(default=None, min_length=1, max_length=500, description="不连续页码列表（如正文 12-18 页加书末附录 240-242 页）；提供时优先于 first/last。")
    allow_empty: bool = Field(default=False, description="确认空白页仅为纯地图/插画且无需补字时设 true，仍会把这些页码保留在 PDF 预览的 selectedPages 中。")
    system: Literal["coc", "dnd"]
    revision: int = Field(ge=0)
    title: Name | None = Field(default=None, description="拆出短篇或章节时的独立模组标题，省略则用原书名。")


class ImportSource(tasks.Strict):
    title: Name
    system: Literal["coc", "dnd"]
    source: str = Field(min_length=1, max_length=2000000)
    revision: int = Field(ge=0)
    book_id: Name | None = Field(default=None, description="来自资料库原书（含扫描版看图识字）时填书籍 ID，以便模组直接启用 PDF 预览并跳转到全书。")
    first: int | None = Field(default=None, ge=1, description="连续页时的起始页码。")
    last: int | None = Field(default=None, ge=1, description="连续页时的结束页码。")
    pages: list[int] | None = Field(default=None, min_length=1, max_length=500, description="用到的全部页码（支持不连续页，如正文加书末附录）；省略时自动从【第X页】提取。")


class Target(tasks.Strict):
    module: Name


class Publish(tasks.Strict):
    revision: int = Field(ge=0)


class Patch(tasks.Strict):
    id: Name
    fields: dict = Field(min_length=1, max_length=20)


class Consent(Target):
    revision: int = Field(ge=0)
    mode: Literal["performance", "adaptation"]
    instruction: str = Field(min_length=1, max_length=1500)
    targets: list[Name] = Field(min_length=1, max_length=80)


class Proposal(Target):
    consent: UUID | None = None
    request_id: UUID
    revision: int = Field(ge=0)
    instruction: str = Field(min_length=1, max_length=1500)
    mode: Literal["edit", "performance", "adaptation"] = "edit"
    changes: list[Patch] = Field(default_factory=list, max_length=80)
    additions: list[Entry] = Field(default_factory=list, max_length=40)


MODELS = dict(
    import_book=ImportBook,
    templates=Templates,
    locate=Locate,
    import_source=ImportSource,
    propose=Proposal,
    proposals=Target,
    publish=Publish,
    report=tasks.Status,
)


def fingerprint(m):
    return tasks.digest(
        tasks.encode(
            [m.get("source"), [(d.get("id"), d.get("text")) for d in m.get("documents", [])]]
        )
    )


def locate(db, user, query):
    from ..routers import table_data

    revision = table_data.revision(db, user.id)
    hits = []
    for key, raw in db.execute(
        "SELECT id,body FROM library WHERE owner=? AND kind='modules'", (user.id,)
    ):
        m = json.loads(raw)
        if key != query.module and m.get("title", "").strip().casefold() != query.module.casefold():
            continue
        hits.append(
            dict(
                module=key,
                title=m.get("title"),
                system=m.get("system"),
                fingerprint=fingerprint(m),
                entries=len(m.get("entries", [])),
            )
        )
    exact = [h for h in hits if h["module"] == query.module]
    hits = exact or hits
    candidates = [
        h
        for h in hits
        if (not query.system or query.system == h["system"])
        and (not query.fingerprint or query.fingerprint == h["fingerprint"])
    ]
    if len(candidates) != 1:
        return dict(
            revision=revision,
            candidates=hits,
            state="ambiguous" if hits else "missing",
            workflow=prep_flow.step(
                "choose" if hits else "source",
                "请核对版本后用编号定位。"
                if hits
                else "请选择已授权原文，使用 import_book 导入授权书页或 import_source 导入文本后再定位。",
            ),
        )
    target = candidates[0]
    m = tasks.read_module(db, user.id, target)
    args = dict(module=target["module"], revision=revision)
    docs = (["@source"] if m.get("source") else []) + [
        d["id"] for d in m.get("documents", []) if d.get("text")
    ]
    result = dict(**target, revision=revision, documents=docs)
    generation = table_data.scope(user)["generation"]
    for (raw,) in db.execute(
        "SELECT body FROM prep_tasks WHERE owner=? ORDER BY rowid DESC", (user.id,)
    ):
        task = json.loads(raw)
        if (
            task["spec"].get("visual_only") or task["generation"] != generation
            or task["spec"]["module"] != target["module"]
            or task["state"] == "cancelled"
        ):
            continue
        try:
            changed = (
                task.get("source_hash")
                and tasks.source_hash(m, task["spec"]) != task["source_hash"]
            )
        except HTTPException:
            changed = True
        if changed or task.get("module_hash") and tasks.module_version(m) != task["module_hash"]:
            return dict(
                **result,
                state="changed",
                workflow=prep_flow.step("changed", "原文或条目已变化，请核对版本。"),
            )
        edition = "edition-" + task["id"]
        if (
            task["state"] == "completed"
            and db.execute(
                "SELECT 1 FROM library WHERE owner=? AND kind='modules' AND id=? AND json_extract(body,'$.prepEdition')=?",
                (user.id, edition, task["id"]),
            ).fetchone()
        ):
            return dict(
                **result,
                state="editable",
                edition=edition,
                task_id=task["id"],
                workflow=prep_flow.step(
                    "edit",
                    "已交付，先读取副本，仅修改指定内容。",
                    "arkham_scene_library",
                    dict(module=edition),
                ),
            )
        if task["state"] != "completed" or task.get("version"):
            return dict(
                **result,
                state="prepared" if task["state"] == "completed" else "resume",
                task_id=task["id"],
                workflow=prep_flow.action(
                    task["id"],
                    True,
                    "inspect",
                    "先检查存量任务，完整任务可用 report 读取成果，勿重建。",
                    "inspect",
                ),
            )
    if m.get("fidelity"):
        return dict(**result,state="editable" if target["entries"] else "review",
                    workflow=prep_flow.step("edit","核对页码、素材与修复清单。","arkham_preparation",
                    dict(action="review_check",arguments=dict(module=target["module"]))))
    if target["entries"]:
        return dict(
            **result,
            state="editable",
            workflow=prep_flow.step(
                "edit",
                "查单卡后仅按要求 propose 局改，不要重新备团。",
                "arkham_scene_library",
                dict(module=target["module"]),
            ),
        )
    if not docs:
        return dict(
            **result, state="empty", workflow=prep_flow.step("source", "请先为当前空模组导入原文。")
        )
    from . import prep_book

    source_documents = tasks.documents(m, dict(document=docs[0], extra_documents=docs[1:]))
    import re
    result["visual_preflight"] = []
    for d in source_documents:
        book_id = d.get("bookId") or (m.get("bookId") if d["id"] == "@source" else None)
        pages = sorted({int(n) for n in re.findall(r"(?m)^【第(\d+)页】", d["text"])})
        if book_id and pages and len(pages) <= 500:
            result["visual_preflight"].append(dict(
                action="visual_preflight", arguments=dict(module=target["module"], document=d["id"],
                                                          book_id=book_id, pages=pages)))
    try:
        result["minimum_requests"] = 3 * sum(len(prep_book.segments(d)) for d in source_documents) + 2
    except HTTPException as exc:
        return dict(**result,state="needs_pages",workflow=prep_flow.step("source",str(exc.detail)+" 请使用 visual_preflight 核对 PDF 原件。"))
    return dict(
        **result,
        state="full",
        workflow=prep_flow.step(
            "full",
            "先用 visual_sources 核对已授权页像。PDF 无授权时用 visual_preflight 预检并提示 KP 授权。唯一匹配授权随任务接入，明确只需文字设 text_only。缺图时须报告未处理范围。",
            "arkham_preparation",
            dict(
                action="create",
                arguments=dict(
                    **args,
                    unified=True,
                    structured=True,
                    document=docs[0],
                    extra_documents=docs[1:],
                ),
            ),
            ("service", "minutes", "max_requests", "request_id", "new_authorization"),
        ),
    )


def schema(db):
    db.execute("""CREATE TABLE IF NOT EXISTS prep_edits(
        owner TEXT, id TEXT, module TEXT, body TEXT, PRIMARY KEY(owner,id))""")


def changes(db, user, module):
    schema(db)
    return [
        json.loads(r[0])
        for r in db.execute(
            "SELECT body FROM prep_edits WHERE owner=? AND module=? ORDER BY rowid DESC",
            (user.id, module),
        )
    ]


def authorize(user, body):
    from ..routers import table_data

    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        schema(db)
        m = tasks.read_module(db, user.id, dict(module=body.module))
        if body.revision != table_data.revision(db, user.id) or not m.get("prepEdition"):
            raise HTTPException(409, "请在最新交付副本中指定补充范围。")
        if not set(body.targets) <= {c["id"] for c in m["entries"]}:
            raise HTTPException(422, "请选择已有对象。")
        key = str(uuid4())
        consent = dict(
            **body.model_dump(), state="authorized", id=key, expires=int(time.time()) + 1800
        )
        db.execute(
            "INSERT INTO prep_edits VALUES (?,?,?,?)",
            (user.id, key, body.module, tasks.encode(consent)),
        )
        return consent


def public_change(row):
    # Internal rollback data may contain private handoff fields outside the selected change.
    if "diff" not in row:
        return row
    return dict(
        row, diff=[{k: v for k, v in d.items() if k != "manualBefore"} for d in row["diff"]]
    )


def proposal(db, user, body, revision):
    m = tasks.read_module(db, user.id, dict(module=body.module))
    if m.get("fidelity") and body.mode=="edit":
        raise HTTPException(403, "原作备团请通过 review_fix 提交有原文依据的局部修复。")
    key = str(body.request_id)
    digest = tasks.digest(tasks.encode(body.model_dump(mode="json", by_alias=True)))
    for old in changes(db, user, body.module):
        if old["id"] == key:
            if old.get("digest") != digest:
                raise HTTPException(409, "请求编号已使用。")
            return public_change(old)
    if body.revision != revision:
        raise HTTPException(409, "请先重新读取版本。")
    if not m.get("entries"):
        raise HTTPException(409, "尚无可编辑资料，请先备团。")
    if body.mode != "edit" and not m.get("prepEdition"):
        raise HTTPException(409, "创作仅对已交付的完整备团副本开放。")
    if m.get("prepEdition") and body.module != "edition-" + m["prepEdition"]:
        raise HTTPException(409, "交付副本编号不匹配。")
    if body.mode != "edit":
        consent = next(
            (p for p in changes(db, user, body.module) if p["id"] == str(body.consent)), None
        )
        if (
            not consent
            or consent["state"] != "authorized"
            or consent["expires"] <= time.time()
            or consent["instruction"] != body.instruction
            or consent["revision"] != revision
            or consent["mode"] != body.mode
            or not {p.id for p in body.changes} <= set(consent["targets"])
        ):
            raise HTTPException(
                403, "交付后请先由 KP 在 AI 二次整理中授权本次补充，proposals 查范围。"
            )
        if any(not any(edge.to in consent["targets"] for edge in c.links) for c in body.additions):
            raise HTTPException(422, "补充内容必须关联已授权对象。")
        if any(
            e.to not in set(consent["targets"]) | {a.id for a in body.additions}
            for a in body.additions
            for e in a.links + a.branches
        ):
            raise HTTPException(403, "新增关联超出授权范围。")
        if any(
            c.quote
            or c.sources
            or c.bookId
            or c.page
            or c.pages
            or c.statSource
            or any(f.quote or f.page for f in c.facts)
            for c in body.additions
        ):
            raise HTTPException(403, "创作不能伪装成原作来源。")
        if any(
            x not in set(consent["targets"]) | {a.id for a in body.additions}
            for a in body.additions
            for fact in a.facts
            for x in fact.related
        ):
            raise HTTPException(403, "细节关联超出授权范围。")
        if body.mode == "performance" and any(
            c.branches
            or c.numbers
            or c.facts
            or c.disclosure
            or c.templateName
            or c.global_
            or c.when
            or c.order is not None
            for c in body.additions
        ):
            raise HTTPException(422, "演出稿不允许添加规则、事件或事实。")
    if body.mode == "performance" and (
        body.changes or any(c.kind != "便签" for c in body.additions)
    ):
        raise HTTPException(422, "演出稿只能新增私密便签。")
    if body.mode == "edit" and body.additions:
        raise HTTPException(422, "局部整理只修改已有条目。")
    if any(not c.get("id") for c in m["entries"]):
        raise HTTPException(409, "旧条目缺少编号，请先在工作台保存并核对。")
    rows = {c["id"]: c for c in m["entries"]}
    diff = []
    for patch in body.changes:
        old = rows.get(patch.id)
        allowed = {
            "name",
            "text",
            "identity",
            "appearance",
            "goal",
            "numbers",
            "disclosure",
            "when",
            "order",
            "global",
            "branches",
            "links",
            "facts",
            "tags",
            "templateName",
        }
        if not old or not patch.fields.keys() <= allowed:
            raise HTTPException(422, "对象或字段不在可编辑范围。")
        Entry.model_validate(
            dict(id=patch.id, kind=old["kind"], name=old["name"], text=old["text"]) | patch.fields
        )
        if body.mode == "adaptation":
            allowed_targets = set(consent["targets"]) | {a.id for a in body.additions}
            for field in ("links", "branches", "facts"):
                for value in patch.fields.get(field, []):
                    if value not in old.get(field, []):
                        refs = value.get("related", []) if field == "facts" else [value["to"]]
                        if set(refs) - allowed_targets:
                            raise HTTPException(403, "修改关联超出授权范围。")
            patch.fields["tags"] = list(
                dict.fromkeys([*old.get("tags", []), *patch.fields.get("tags", []), "AI 改编"])
            )
        before = {f: old.get(f) for f in patch.fields}
        if before != patch.fields:
            diff.append(dict(id=patch.id, name=old["name"], before=before, after=patch.fields))
            rows[patch.id] = old | patch.fields
    for addition in body.additions:
        if addition.id in rows or not addition.secret:
            raise HTTPException(422, "新增编号冲突或不是私密条目。")
        row = addition.model_dump(by_alias=True, exclude_none=True, exclude_defaults=True)
        row.update(secret=True, tags=addition.tags)
        row["tags"] = sorted(
            set(row["tags"] + ["AI 演出稿" if body.mode == "performance" else "AI 改编"])
        )
        rows[addition.id] = row
        diff.append(dict(id=addition.id, name=addition.name, before=None, after=row))
    ids = {d["id"] for d in diff}
    if len(diff) != len(ids):
        raise HTTPException(422, "请合并同一对象的修改。")
    if not diff:
        return dict(state="unchanged")
    validate_entries(m, list(rows.values()), ids)
    if body.mode != "edit":
        consent.update(state="used")
        db.execute(
            "UPDATE prep_edits SET body=? WHERE owner=? AND id=?",
            (tasks.encode(consent), user.id, consent["id"]),
        )
    entry = dict(
        id=key,
        digest=digest,
        module=body.module,
        revision=revision,
        state="pending",
        instruction=body.instruction,
        mode=body.mode,
        diff=diff,
    )
    if (
        db.execute(
            "INSERT OR IGNORE INTO prep_edits VALUES (?,?,?,?)",
            (user.id, key, body.module, tasks.encode(entry)),
        ).rowcount
        != 1
    ):
        raise HTTPException(409, "请求编号冲突。")
    return entry


def update_manual(db, user, module, edition, change, undo):
    """Invalidate trial receipts when a reviewed card changes the unopened private manual."""
    from . import prep_launch

    if not edition or module != "edition-" + edition:
        return
    task = tasks.load(db, user.id, edition)
    if task.get("branch") or task["state"] != "completed" or not task.get("definition"):
        return
    book = prep_launch.load_book(db, user.id, task)
    aliases = book.get("archiveRefs", {})
    by_id = {e["id"]: e for e in book["entries"]}
    for d in change["diff"]:
        if d["before"] is None:
            if undo:
                book["entries"].remove(by_id[aliases.pop(d["id"])])
            else:
                ident = "addition-" + tasks.digest(d["id"])[:24]
                aliases[d["id"]] = ident
                by_id[ident] = dict(id=ident, archiveId=d["id"], secret=True)
                book["entries"].append(by_id[ident])
    for d in change["diff"]:
        target = by_id.get(aliases.get(d["id"]))
        if target is None:
            continue
        patch = d["before"] if undo else d["after"]
        # Preserve the pre-edit projection for exact per-field undo, including absent values.
        if not undo:
            d["manualBefore"] = {k: target[k] for k in patch if k in target}
        for k, v in patch.items():
            if k in ("id", "secret"):
                continue
            if undo:
                if k in d.get("manualBefore", {}):
                    target[k] = d["manualBefore"][k]
                else:
                    target.pop(k, None)
                continue
            if k in ("links", "branches"):
                v = [dict(edge, to=aliases[edge["to"]]) for edge in v if edge["to"] in aliases]
            if k == "facts":
                v = [
                    dict(f, related=[aliases[i] for i in f.get("related", []) if i in aliases])
                    for f in v
                ]
            target[k] = v
    task["version"] = tasks.digest(tasks.encode(book))
    for k in ("preview", "trial"):
        task.pop(k, None)
    task["audit"]["simulation"] = prep_stages.exercise(book)
    db.execute(
        "UPDATE prep_books SET version=?,book=? WHERE owner=? AND task=?",
        (task["version"], tasks.encode(book), user.id, edition),
    )
    tasks.save(db, user.id, task)


def decide(user, module, key, action):
    from ..routers import table_data

    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        target = next((p for p in changes(db, user, module) if p["id"] == key), None)
        if not target:
            raise HTTPException(404, "找不到此提案。")
        undo = action == "undo"
        if target["state"] != ("applied" if undo else "pending"):
            raise HTTPException(409, "此操作已处理。")
        if action == "reject":
            target.update(state="rejected")
            db.execute(
                "UPDATE prep_edits SET body=? WHERE owner=? AND id=?",
                (tasks.encode(target), user.id, key),
            )
            return target
        m = tasks.read_module(db, user.id, dict(module=module))
        if db.execute(
            "SELECT 1 FROM library WHERE owner=? AND kind='sessions' AND json_extract(body,'$.moduleId')=?",
            (user.id, module),
        ).fetchone():
            raise HTTPException(409, "已有存档引用，不能修改此版本。")
        revision = table_data.revision(db, user.id)
        if undo:
            affected = {d["id"]: set(d["after"]) for d in target["diff"]}
            for later in changes(db, user, module):
                if (
                    later["state"] == "applied"
                    and later.get("saved", 0) > target.get("saved", 0)
                    and any(affected.get(d["id"], set()) & d["after"].keys() for d in later["diff"])
                ):
                    raise HTTPException(409, "该字段还有更新的修改，请先撤销后续操作。")
        if not undo and revision != target["revision"]:
            raise HTTPException(409, "版本已变化，请重新提出修改。")
    rows = {e["id"]: e for e in m["entries"]}
    for d in target["diff"]:
        row = rows.get(d["id"])
        old, new = (d["after"], d["before"]) if undo else (d["before"], d["after"])
        if (
            (old is None and row is not None)
            or (old is not None and (not row or any(row.get(k) != v for k, v in old.items())))
            or (new is None and row != old)
        ):
            raise HTTPException(409, "存在后续编辑，已保留当前内容。")
        if new is None:
            del rows[d["id"]]
        else:
            rows[d["id"]] = {
                k: v for k, v in ((row or {}) | new).items() if v is not None or k not in new
            }
    if undo and any(d["before"] is None for d in target["diff"]):
        removed = {d["id"] for d in target["diff"] if d["before"] is None}
        remaining = tasks.encode(
            [list(rows.values()), m.get("scenePlans"), m.get("assets"), m.get("resources")]
        )
        if any(tasks.encode(i) in remaining for i in removed):
            raise HTTPException(409, "新增对象已被引用，请先处理关联。")

    def mark(db):
        state = "undone" if undo else "applied"
        previous = tasks.encode(target)
        update_manual(db, user, module, m.get("prepEdition"), target, undo)
        target.update(state=state, saved=revision + 1)
        if (
            db.execute(
                "UPDATE prep_edits SET body=? WHERE owner=? AND id=? AND body=?",
                (tasks.encode(target), user.id, key, previous),
            ).rowcount
            != 1
        ):
            raise HTTPException(409, "提案已变化。")

    return table_data.persist(
        table_data.Change(
            kind="modules", id=module, revision=revision, value=dict(m, entries=list(rows.values()))
        ),
        user,
        mark,
    )


def dispatch(user, action, body, key=None):
    from ..routers import table_data, prep_worker

    book_id = getattr(body, "book_id", None)
    raw_pages = {}
    doc_title = None
    doc_first = getattr(body, "first", None)
    doc_last = getattr(body, "last", None)
    doc_pages = getattr(body, "pages", None)
    if action == "import_book":
        from ..config import SessionLocal
        from ..routers.books.pages import get_page_text
        from ..mcp_server.tools.library import load_book
        from ..mcp_server.tools import ToolContext

        if body.pages:
            chosen = sorted({int(p) for p in body.pages})
            if not chosen or chosen[0] < 1 or len(chosen) > 500:
                raise HTTPException(422, "pages 需为 1 至 500 个有效页码。")
        else:
            if body.last is None or not 0 <= body.last - body.first < 500:
                raise HTTPException(422, "请选择连续的 1 至 500 页，或用 pages 传不连续页码。")
            chosen = list(range(body.first, body.last + 1))
        book_id = body.book_id
        with SessionLocal() as session:
            info = load_book(ToolContext(user, {}, session), book_id)
            if info.get("page_count") and chosen[-1] > info["page_count"]:
                raise HTTPException(422, "页码超出所选书籍。")
            pages = []
            empty_pages = []
            for i in chosen:
                content = get_page_text(book_id=book_id, page_num=i, current_user=user, db=session)[
                    "text"
                ].strip()
                raw_pages[str(i)] = content
                if not content:
                    empty_pages.append(i)
                    continue
                pages.append(f"【第{i}页】\n{content}")
        if empty_pages and not body.allow_empty:
            shown = "、".join(map(str, empty_pages[:50]))
            more = f" 等共 {len(empty_pages)} 页" if len(empty_pages) > 50 else ""
            raise HTTPException(
                409,
                f"以下页码没有文字（可能是扫描页、图片或纯地图页）：第 {shown} 页{more}。"
                "请先查看缺字原页，保留全部页码并用 review_pages 逐字校正；"
                "若确认全是纯地图/插画无需文字，可传 allow_empty=true（仍保留在 PDF 预览中）。",
            )
        if not pages:
            pages = [f"【第{chosen[0]}页】"]
        doc_title = info["title"]
        doc_pages = chosen
        contiguous = chosen == list(range(chosen[0], chosen[-1] + 1))
        doc_first = chosen[0] if contiguous else None
        doc_last = chosen[-1] if contiguous else None
        body = ImportSource(
            title=body.title or info["title"],
            system=body.system,
            revision=body.revision,
            source="\n".join(pages),
            book_id=book_id,
            first=doc_first,
            last=doc_last,
            pages=doc_pages,
        )
        action = "import_source"
    if action == "templates":
        return contract(body.system, body.kind)
    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        rev = table_data.revision(db, user.id)
        if action == "locate":
            from . import prep_direct

            info = locate(db, user, body)
            info["app_model_configured"] = prep_direct.app_model_configured()
            return info
        if action == "proposals":
            return [
                public_change(p)
                for p in changes(db, user, body.module)
                if p["state"] != "used" and p.get("expires", time.time() + 1) > time.time()
            ]
        if action == "propose":
            return proposal(db, user, body, rev)
        if action == "import_source":
            mid = "source-" + tasks.digest(
                tasks.encode([body.system, body.title, book_id, body.source])
            )
            if db.execute(
                "SELECT 1 FROM library WHERE owner=? AND kind='modules' AND id=?", (user.id, mid)
            ).fetchone():
                from . import prep_direct

                info = locate(db, user, Locate(module=mid))
                info["app_model_configured"] = prep_direct.app_model_configured()
                return info
            if locate(db, user, Locate(module=body.title))["state"] != "missing":
                raise HTTPException(409, "已有同名模组，请核对版本。")
            result = dict(title=body.title, system=body.system, entries=[])
            from . import prep_fidelity
            if raw_pages:
                result["fidelity"] = prep_fidelity.manifest(info["page_count"], raw_pages)
            elif not book_id:
                result["fidelity"] = prep_fidelity.manifest(0, {})
            if result.get("fidelity"):
                prep_fidelity.refresh(result)
            if book_id:
                import re

                result["bookId"] = book_id
                selected = sorted({int(p) for p in doc_pages}) if doc_pages else sorted(
                    {int(n) for n in re.findall(r"(?m)^【第(\d+)页】", body.source)}
                )
                doc_entry = dict(
                    id=book_id,
                    bookId=book_id,
                    title=doc_title or body.title,
                    text=body.source,
                )
                if selected:
                    doc_entry["selectedPages"] = selected
                    if selected == list(range(selected[0], selected[-1] + 1)):
                        doc_entry["first"] = selected[0]
                        doc_entry["last"] = selected[-1]
                elif doc_first is not None:
                    doc_entry["first"] = doc_first
                    if doc_last is not None:
                        doc_entry["last"] = doc_last
                result["documents"] = [doc_entry]
            else:
                result["source"] = body.source
        else:
            task = tasks.load(db, user.id, key)
            if not task.get("definition") or task["state"] != "completed":
                raise HTTPException(409, "仅适用于已完成的统一备团任务。")
            saved = prep_stages.records(db, task)
            n = len(task["segments"])
            _, rows, issues = prep_stages.merge(task, saved)
            if task["generation"] != table_data.scope(user)["generation"]:
                raise HTTPException(409, "资料库已更换，请重新核对。")
            if action == "report":
                issues=list(dict.fromkeys(issues+task["audit"]["issues"]))
                flow = (
                    prep_flow.step("blocked", "先修正未解决的复核问题。")
                    if issues
                    else prep_flow.action(
                        task["id"],
                        True,
                        "publish",
                        "另存私密备团副本，不开启游戏。",
                        "publish",
                        dict(revision=rev),
                    )
                )
                return dict(
                    map_set_version=task.get("map_set_version"),
                    visual=task.get("visual"),
                    workflow=flow,
                    version=task["version"],
                    audit=task["audit"],
                    plan=saved[n],
                    rehearsal={k: v for k, v in saved[-1].items() if k != "repairs"},
                    coverage=[
                        dict(
                            index=i,
                            page=s["page"],
                            document=s["document"],
                            reading=saved[i]["summary"],
                            review=saved[2 * n + 1 + i]["finding"],
                            cards=len(a["cards"]),
                            exclusion=a.get("exclusion", ""),
                        )
                        for i, (s, a) in enumerate(
                            zip(task["segments"], prep_stages.effective(task, saved))
                        )
                    ],
                    issues=issues,
                    revision=rev,
                )
            if issues or task["audit"]["issues"]:
                raise HTTPException(409, "尚有复核问题，请核对报告。")
            mid = "edition-" + task["id"]
            if db.execute(
                "SELECT 1 FROM library WHERE owner=? AND kind='modules' AND id=?", (user.id, mid)
            ).fetchone():
                return dict(module=mid, revision=rev)
            m, _ = prep_worker.validate(db, user, task)
            if task["definition"] != contract(task["system"])["version"]:
                raise HTTPException(409, "归档规则已变化，请核对后重新整理。")
            plans = prep_stages.arrangements(task, saved)
            from . import prep_core
            rows,templates = prep_core.edition(rows, (x for p in plans for x in p["entries"]))
            result = dict(
                scenePlans=plans,
                templates=templates,
                title=m["title"] + " · 备团副本",
                system=task["system"],
                entries=rows,
                prepEdition=task["id"],
                **({"visualTask":task["id"]} if task.get("visual") else {}),
                prepReport=[saved[n]["overview"], *saved[n]["risks"], *task["audit"].get("warnings", [])],
            )
            docs = tasks.documents(m, task["spec"])
            result["documents"] = [
                dict(id=d["id"], title=d.get("title") or m["title"], text=d["text"]) for d in docs
            ]

    def attach(db):
        if action != "publish":
            return
        from . import atlas

        stored = db.execute(
            "SELECT book FROM prep_books WHERE owner=? AND task=? AND version=?",
            (user.id, task["id"], task["version"]),
        ).fetchone()
        if not stored or tasks.digest(stored[0]) != task["version"]:
            raise HTTPException(409, "手册版本不一致。")
        compiled = json.loads(stored[0])
        from . import prep_quality
        prep_quality.enrich(result["entries"], compiled.get("catalog", {}))
        if compiled.get("mapSetVersion"):
            from . import prep_maps
            prep_maps.verify(db,user.id,task,compiled)
            prep_maps.check_metadata(user,task,db)
            prep_maps.publish(db,user.id,task,mid,result)
        elif compiled.get("mapVersion"):
            plan = atlas.load(db, user.id, task["draft_id"], compiled["mapVersion"])
            if not plan:
                raise HTTPException(409, "缺少已保存地图，请核对原任务。")
            refs = {v: k for k, v in compiled.get("archiveRefs", {}).items()}
            for room in plan.rooms:
                if room.entry:
                    room.entry = refs.get(room.entry, "")
            result["mapVersion"] = atlas.save(db, user.id, mid, plan)
            for p in plans:
                if p["kind"] == "explore":
                    p["mapVersion"] = result["mapVersion"]
        # Keep unconfigured intentions in the private report, not the usable plan list.
        active = []
        for plan in result.get("scenePlans", []):
            if plan.get("media") or plan.get("mapVersion") or plan.get("units"):
                active.append(plan)
            elif plan["kind"] != "cue":
                result["prepReport"].append(plan["name"] + " · 待配置 · " + plan["trigger"])
        result["scenePlans"] = active

    item = table_data.Change(kind="modules", id=mid, revision=body.revision, value=result)
    result = item.value
    response = table_data.persist(item, user, attach)
    out = dict(module=mid, revision=response["revision"])
    if action == "import_source":
        from . import prep_direct

        out["app_model_configured"] = prep_direct.app_model_configured()
        out["next"] = "review_pages" if raw_pages else "parse"
    return out
