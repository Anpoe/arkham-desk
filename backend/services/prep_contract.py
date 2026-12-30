"""Shared preparation definitions and validation for desktop, worker and private tasks."""

import re
from typing import Literal

from fastapi import HTTPException
from . import prep_tasks as tasks, random_tables
from .desk_protocol import Entry, Name


class Templates(tasks.Strict):
    system: Literal["coc", "dnd"]
    kind: Name | None = None


def contract(system, kind=None):
    from ..routers import table

    tools = table.tools_for(system)
    if kind and kind not in tools:
        raise HTTPException(422, "请按当前规则选择分类。")
    rules = dict(
        grades=["直接", "成功"] + (["困难成功", "极难成功", "大成功"] if system == "coc" else []),
        disclosure="[等级]条件→可透露内容，每项一行。直接也须有前提。",
        links="事实关系。子地点→子地点位于→建筑，场景→发生于→地点，场景→包含事件→事件，事件→属于场景→场景。在场、驻守、触发、可互动、线索或秘密按依据直连。",
        branches="仅场景，label 是原作跳转条件。facts.related 表示跨卡展示。保存时所有引用使用 ID。",
        order="场景与事件填整数 order，并行同序。跨幕事件 global=true。",
        citations="逐字连续引文，页码整数。未知省略，保留冲突。身份、外貌、目标、数值、披露分栏。",
        sections="按【标题】换行填 text，空小节略去。模板、提示和示例均不是原作。首次禁止创作。",
        example="[直接]进入书房→看见书桌。禁止因模板有朗读描述而编写台词。",
    )
    schema = Entry.model_json_schema()
    from . import prep_stages, prep_book, prep_quality, prep_core

    version = tasks.digest(
        tasks.encode(
            [
                tools,
                rules,
                schema,
                table.extraction_prompt(system),
                table.review_guide(system),
                prep_book.PROMPT, prep_quality.guide(system), prep_quality.REVIEW,
                [(k, v[1], prep_core.guide(k,system), v[0].model_json_schema()) for k, v in prep_stages.STAGES.items()],
            ]
        )
    )
    return dict(
        system=system,
        version=version,
        rules=rules,
        entry=schema,
        templates={kind: tools[kind]} if kind else tools,
    )


def validate_entries(module, rows, changed, *, archive=False):
    definitions = contract(module["system"])
    identified = [r for r in rows if r.get("id")]
    ids = {e["id"] for e in identified}
    if len(ids) != len(identified) or (archive and len(ids) != len(rows)):
        raise HTTPException(422, "条目 ID 重复。")
    prior = {e["id"]: e for e in module.get("entries", []) if e.get("id")}
    for row in identified:
        key = row["id"]
        if key not in changed:
            continue
        old = prior.get(key, {})
        kind = row["kind"]

        def check(field):
            return archive or not old or old.get("kind") != kind or old.get(field) != row.get(field)

        def require(condition, detail):
            if not condition:
                raise HTTPException(422, f"{key} · {detail}")

        tool = definitions["templates"].get(kind)
        if check("kind"):
            require(tool or (not archive and kind == "便签"), "分类与规则系统不符")
        if check("text"):
            require(row["text"].strip(), "缺正文")
            if not archive:
                from . import prep_quality
                require(not prep_quality.EMPTY.search(row["text"]), "正文含未填写的占位值")
            if kind == "随机表":
                try:
                    random_tables.parse(row["text"])
                except ValueError as exc:
                    raise HTTPException(422, "请核对随机表骰式与区间。") from exc
        if kind in ("场景", "事件") and check("order"):
            require(type(row.get("order")) is int, "需要整数 order")
        if check("global"):
            require(not row.get("global") or kind == "事件", "仅事件可设全局")
        if check("branches"):
            require(not row.get("branches") or kind == "场景", "分支限场景")
        if check("disclosure") and row.get("disclosure"):
            require(tool and tool["gated"], "当前分类不支持披露")
            for line in row["disclosure"].splitlines():
                if line.strip():
                    m = re.fullmatch(r"\[([^\]]+)\]\s*(\S.*?)\s*→\s*(\S.*)", line.strip())
                    require(m and m[1] in definitions["rules"]["grades"], "披露等级或格式不符")
        for field in ("links", "branches", "facts"):
            if not check(field):
                continue
            seen = set()
            for edge in row.get(field, []):
                for target in edge.get("related", []) if field == "facts" else [edge["to"]]:
                    require(target in ids and target != key, "引用目标不存在或指向自身")
                    if field != "facts":
                        pair = (target, edge["label"])
                        require(pair not in seen, "重复关联")
                        seen.add(pair)
        if archive:
            require(row.get("secret", True), "首次整理不得公开")
        if tool:
            for f in ("numbers", "identity", "goal", "appearance", "templateName", "when", "order"):
                if check(f) and row.get(f) not in (None, ""):
                    require(f in tool["fields"], f"分类不支持 {f}")
