"""Direct MCP bridge for the built-in 7-step 'AI 解析' pipeline.

Supports two modes sharing the exact same prompts, schemas, validation and merge logic:
- mode='app': runs in the background using the app's configured prep model.
- mode='mcp': returns each step's prompt/schema/source for the MCP client's own model.

Safety rules enforced on creation and save:
- Only empty modules (no existing entries) may run full 'AI 解析'; never overwrites.
- mode='app' requires confirm_model=True before consuming configured model quota.
"""

from __future__ import annotations

import asyncio
from contextlib import closing
from copy import deepcopy
import json
import logging
import re
import time
import unicodedata
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .. import config
from . import prep_core, prep_tasks as tasks, prep_fidelity as fidelity

log = logging.getLogger("grimoire.prep_direct")

workers: dict[str, asyncio.Task] = {}

_PAGE_MARKER = re.compile(r"【第\s*(\d+)\s*页】")
_STAT_CONT = re.compile(
    r"^(?:\||护甲等级|生命值|速度|力量|敏捷|体质|智力|感知|魅力|豁免|技能|感官|语言|挑战等级|"
    r"伤害抗性|伤害免疫|状态免疫|【特性】|【动作】|【附赠动作】|【反应】|【传奇动作】|"
    r"AC\b|HP\b|Speed\b|STR\b|DEX\b|CON\b|INT\b|WIS\b|CHA\b|CR\b|Actions\b|Reactions\b|Legendary\b)",
    re.IGNORECASE,
)
_VALUE_TOKEN = re.compile(r"[+-]?\d*[dD]\d+(?:[+-]\d+)?|[+-]?\d+(?:\.\d+)?%?|N/A", re.IGNORECASE)
_BINDING_TOKEN = re.compile(
    r"(?:护甲等级|生命值|力量|敏捷|体质|智力|感知|魅力|\b(?:STR|CON|SIZ|DEX|APP|INT|POW|EDU|HP|MP|SAN|MOV|DB|DC))\s*:?\s*[+-]?\d+",
    re.IGNORECASE,
)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ParseStart(Strict):
    request_id: UUID
    module: str = Field(min_length=1, max_length=128)
    revision: int = Field(ge=0)
    mode: Literal["app", "mcp"] = "app"
    confirm_model: bool = False


class ParseStatus(Strict):
    task_id: str = Field(min_length=1, max_length=64)


class ParseSubmit(Strict):
    task_id: str = Field(min_length=1, max_length=64)
    request_id: UUID
    draft: str = Field(min_length=1, max_length=120000)


def _schema(db) -> None:
    db.execute(
        """CREATE TABLE IF NOT EXISTS direct_prep_tasks(
            owner TEXT, id TEXT, request TEXT, body TEXT NOT NULL,
            PRIMARY KEY(owner, id), UNIQUE(owner, request))"""
    )


def _key(value: str) -> str:
    return re.sub(r"[\s·•・‧]+", "", unicodedata.normalize("NFKC", value)).lower()


def _safe_cut(text: str, limit: int) -> int:
    floor = max(1, int(limit * 0.55))
    window = text[floor:limit]
    for pattern in (r"\n\n", r"\n"):
        best = -1
        for match in re.finditer(pattern, window):
            pos = floor + match.end()
            nxt = text[pos : pos + 32].lstrip()
            if not _STAT_CONT.match(nxt):
                best = pos
        if best > 0:
            return best
    nl = window.rfind("\n")
    return floor + nl + 1 if nl >= 0 else limit


def split_sections(text: str, limit: int = 6000) -> list[str]:
    parts: list[str] = []
    current = ""
    for page in re.split(r"(?m)(?=^【第\d+页】)", text):
        if not page:
            continue
        if len(current) + len(page) <= limit:
            current += page
            continue
        if current.strip():
            parts.append(current)
            current = ""
        if len(page) <= limit:
            current = page
            continue
        marker_match = re.match(r"^【第\d+页】\s*", page)
        marker = marker_match.group(0).strip() + "\n" if marker_match else ""
        rest = page
        while len(rest) > limit:
            cut = _safe_cut(rest, limit)
            parts.append(rest[:cut])
            tail = rest[cut:]
            rest = tail if tail.startswith("【第") or not marker else marker + tail
        current = rest
    if current.strip():
        parts.append(current)
    return parts


def _collect_parts(module: dict[str, Any]) -> list[dict[str, Any]]:
    parts: list[dict[str, Any]] = []
    if isinstance(module.get("source"), str) and module["source"].strip():
        parts.append(
            {
                "bookId": module.get("bookId"),
                "title": module.get("title") or "原文",
                "text": module["source"],
            }
        )
    for doc in module.get("documents") or []:
        if isinstance(doc, dict) and isinstance(doc.get("text"), str) and doc["text"].strip():
            parts.append(
                {
                    "bookId": doc.get("bookId") or module.get("bookId"),
                    "title": doc.get("title") or module.get("title") or "原文",
                    "text": doc["text"],
                }
            )
    return parts


def _index_batches(parts: list[dict[str, Any]]) -> list[str]:
    if len(parts) <= 1:
        return []
    batches: list[str] = []
    for part in parts:
        text = part["text"]
        if not batches or len(batches[-1]) + len(text) > 30000:
            batches.append(text)
        else:
            batches[-1] += text
    return batches


def _proof_parts(parts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for group, part in enumerate(parts):
        for chunk in split_sections(part["text"], 5200):
            result.append({**part, "text": chunk, "group": group})
    return result


def _entry_sources(entry: dict[str, Any], part: dict[str, Any]) -> list[dict[str, Any]]:
    refs = list(entry.get("sources") or [])
    for fact in entry.get("facts") or []:
        if (fact.get("page") or fact.get("quote")) and not any(
            r.get("page") == fact.get("page") and r.get("quote") == fact.get("quote") for r in refs
        ):
            refs.append({"page": fact.get("page"), "quote": fact.get("quote")})
    pages = []
    if entry.get("page") is not None:
        pages.append(entry["page"])
    for p in entry.get("pages") or []:
        if p not in pages:
            pages.append(p)
    for page in pages:
        if not any(r.get("page") == page for r in refs):
            refs.append({"page": page, "quote": entry.get("quote") if page == entry.get("page") else None})
    if not refs and entry.get("quote"):
        refs.append({"quote": entry.get("quote")})
    return [
        {k: v for k, v in {**r, "title": part.get("title"), "bookId": part.get("bookId")}.items() if v is not None}
        for r in refs
    ]


def _merge_facts(facts: list[dict[str, Any]] | None) -> list[dict[str, Any]] | None:
    if not facts:
        return None
    unique: dict[str, dict[str, Any]] = {}
    for f in facts:
        k = json.dumps(
            [(f.get("label") or "").strip(), (f.get("text") or "").strip(), f.get("page"), (f.get("quote") or "").strip()],
            ensure_ascii=False,
        )
        prior = unique.get(k)
        related = list(dict.fromkeys([*(prior.get("related") if prior else []), *(f.get("related") or [])]))
        row = dict(f)
        if related:
            row["related"] = related
        else:
            row.pop("related", None)
        unique[k] = row
    return list(unique.values())


def _references(entry: dict[str, Any]) -> list[dict[str, Any]]:
    refs = list(entry.get("sources") or [])
    first_title = refs[0].get("title") if refs else None
    for fact in entry.get("facts") or []:
        if (fact.get("page") or fact.get("quote")) and not any(
            r.get("page") == fact.get("page") and r.get("quote") == fact.get("quote") for r in refs
        ):
            refs.append(
                {
                    "bookId": entry.get("bookId"),
                    "title": first_title,
                    "page": fact.get("page"),
                    "quote": fact.get("quote"),
                }
            )
    seen_pages = []
    for p in [entry.get("page"), *(entry.get("pages") or [])]:
        if p is not None and p not in seen_pages:
            seen_pages.append(p)
    for page in seen_pages:
        if not any(r.get("page") == page and (r.get("bookId") or entry.get("bookId")) == entry.get("bookId") for r in refs):
            refs.append(
                {
                    "bookId": entry.get("bookId"),
                    "page": page,
                    "quote": entry.get("quote") if page == entry.get("page") else None,
                }
            )
    if entry.get("quote") and not any(r.get("quote") == entry.get("quote") for r in refs):
        refs.append({"bookId": entry.get("bookId"), "page": entry.get("page"), "quote": entry.get("quote")})
    return refs


def _merge_refs(entry: dict[str, Any], refs: list[dict[str, Any]]) -> None:
    unique: dict[str, dict[str, Any]] = {}
    for r in refs:
        k = json.dumps([r.get("bookId"), r.get("title"), r.get("page"), r.get("quote")], ensure_ascii=False)
        unique[k] = {rk: rv for rk, rv in r.items() if rv is not None}
    if unique:
        entry["sources"] = list(unique.values())
    pages = sorted({r["page"] for r in refs if r.get("page") is not None})
    if pages:
        entry["pages"] = pages
        entry.setdefault("page", pages[0])


def _instance(entry: dict[str, Any]) -> Any:
    kind = entry.get("kind")
    if kind == "事件":
        when = (entry.get("when") or "").strip()
        order = entry.get("order")
        return [when, order, None if (when or order is not None) else entry.get("text")]
    if kind == "物品":
        m = re.match(r"^(原本|手抄本|第[一二三四五六七八九十\d]+(?:册|份|本|件))(?=[，。：「\s]|$)", entry.get("text") or "")
        return m.group(1) if m else None
    return None


def _merge_profile_lines(existing: str | None, incoming: str) -> str:
    kept: list[str] = []
    for raw in [existing, incoming]:
        for line in (raw or "").splitlines():
            s = line.strip()
            if not s:
                continue
            sk = _key(s)
            if not sk:
                continue
            dup = next((i for i, x in enumerate(kept) if _key(x) == sk or sk in _key(x) or _key(x) in sk), -1)
            if dup == -1:
                kept.append(s)
            elif len(sk) > len(_key(kept[dup])):
                kept[dup] = s
    return "\n".join(kept)


def merge_parsed(entries: list[dict[str, Any]], supplements: list[dict[str, Any]] | None = None, system: str = "coc") -> list[dict[str, Any]]:
    supplements = supplements or []
    result: dict[str, dict[str, Any]] = {}
    seen_text: dict[str, set[str]] = {}
    ids_by_title: dict[str, list[str]] = {}
    for i, e in enumerate([*entries, *supplements]):
        sources = e.get("sources") or []
        first_title = sources[0].get("title") if sources else None
        title = json.dumps([e.get("bookId") or first_title, e.get("kind"), _key(e.get("name") or "")], ensure_ascii=False)
        candidates = ids_by_title.get(title, [])
        is_proof = i >= len(entries)
        target = result.get(candidates[0]) if (is_proof and len(candidates) == 1) else None
        same_event = e.get("kind") != "事件" or (
            target is not None and target.get("when") == e.get("when") and target.get("order") == e.get("order")
        )
        key_id = candidates[0] if (target is not None and same_event) else json.dumps([title, _instance(e)], ensure_ascii=False)
        prior = result.get(key_id)
        refs = _references(e)
        if prior is None:
            row = deepcopy(e)
            merged_facts = _merge_facts(row.get("facts"))
            if merged_facts:
                row["facts"] = merged_facts
            else:
                row.pop("facts", None)
            ids_by_title.setdefault(title, []).append(key_id)
            _merge_refs(row, refs)
            result[key_id] = row
            seen_text[key_id] = {row.get("text") or ""}
            continue
        _merge_refs(prior, [*(prior.get("sources") or []), *refs])
        texts = seen_text[key_id]
        if not e.get("templateOnly") and e.get("numbers"):
            prior["templateOnly"] = False
        if not prior.get("templateName") and e.get("templateName"):
            prior["templateName"] = e["templateName"]
        if e.get("numbers") and prior.get("numbers") != e.get("numbers"):
            prior["numbers"] = "\n".join(x for x in [prior.get("numbers"), e.get("numbers")] if x)
        merged_facts = _merge_facts([*(prior.get("facts") or []), *(e.get("facts") or [])])
        if merged_facts:
            prior["facts"] = merged_facts
        text = e.get("text") or ""
        if (not is_proof or not e.get("facts")) and text and text not in texts and text not in (prior.get("text") or ""):
            texts.add(text)
            sep = "\n" if text.startswith("【") else ""
            prefix = f"【第{e['page']}页】{sep}" if e.get("page") else ""
            prior["text"] = f"{prior.get('text', '')}\n{prefix}{text}"
        if prior.get("order") is None and e.get("order") is not None:
            prior["order"] = e["order"]
        if prior.get("page") is None and e.get("page") is not None:
            prior["page"] = e["page"]
        prior["secret"] = bool(prior.get("secret") or e.get("secret"))
        if e.get("global"):
            prior["global"] = True
        for field in ("identity", "appearance", "goal", "disclosure", "when"):
            val = e.get(field)
            if val and prior.get(field) != val:
                if system == "dnd" and field in ("identity", "appearance", "goal"):
                    prior[field] = _merge_profile_lines(prior.get(field), val)
                elif system == "dnd" and field == "disclosure":
                    seen_d: set[str] = set()
                    kept_d: list[str] = []
                    for raw in [prior.get(field), val]:
                        for line in (raw or "").splitlines():
                            s = line.strip()
                            nk = _key(s)
                            if nk and nk not in seen_d:
                                seen_d.add(nk)
                                kept_d.append(s)
                    prior[field] = "\n".join(kept_d)
                else:
                    prior[field] = "\n".join(
                        dict.fromkeys(
                            line for raw in [prior.get(field), val] if raw for line in raw.splitlines()
                        )
                    )
        prior["tags"] = list(dict.fromkeys([*(prior.get("tags") or []), *(e.get("tags") or [])]))
        for field in ("links", "branches"):
            edges = [*(prior.get(field) or []), *(e.get(field) or [])]
            dedup: list[dict[str, str]] = []
            seen_e: set[tuple[str, str]] = set()
            for edge in edges:
                pair = (edge.get("to", ""), edge.get("label", ""))
                if pair not in seen_e:
                    seen_e.add(pair)
                    dedup.append(edge)
            if dedup:
                prior[field] = dedup
        if system == "dnd" and prior.get("kind") == "怪物" and re.search(r"(护甲等级|生命值|\bAC\b|\bHP\b)", prior.get("text") or ""):
            prior["text"] = re.sub(r"^待补数据块[。：:\s]*", "", prior.get("text") or "").strip()
    return list(result.values())


def resolve_links(added: list[dict[str, Any]], system: str, unresolved: list[str]) -> list[dict[str, Any]]:
    from ..routers import table

    known_kinds = set(table.tools_for(system)) | {"时间线"}
    names: dict[str, list[dict[str, Any]]] = {}
    for e in added:
        names.setdefault(_key(e.get("name") or ""), []).append(e)

    def _resolve(edges: list[dict[str, str]] | None, source: dict[str, Any], edge_type: str) -> list[dict[str, str]] | None:
        if edges is None:
            return None
        seen: set[tuple[str, str]] = set()
        out: list[dict[str, str]] = []
        for l in edges:
            raw = _key(l.get("to") or "")
            targets = names.get(raw)
            typed = re.match(r"^([^:：]+)[:：](.+)$", raw)
            if not targets and typed and typed.group(1) in known_kinds:
                kind_prefix, title = typed.group(1), typed.group(2)
                while title.startswith(kind_prefix + ":"):
                    title = title[len(kind_prefix) + 1 :]
                targets = [e for e in names.get(title, []) if e.get("kind") == kind_prefix]
            if targets and len(targets) > 1 and edge_type == "关联":
                label = l.get("label") or ""
                if re.match(r"^(工作地点|发生地点|所在地|发生于|发生地|地处)$", label):
                    cand = [e for e in targets if e.get("kind") == "地点"]
                    if len(cand) == 1:
                        targets = cand
                elif re.match(r"^(所属组织|所属机构|所属势力|所属派系)$", label):
                    cand = [e for e in targets if e.get("kind") in ("组织", "派系")]
                    if len(cand) == 1:
                        targets = cand
            if not targets or len(targets) != 1 or targets[0]["id"] == source["id"]:
                reason = "未找到目标" if not targets else ("同名目标" if len(targets) > 1 else "指向自身")
                unresolved.append(f"{edge_type} · {source.get('name')} → {l.get('to')}（{l.get('label')}，{reason}）")
                continue
            to_id = targets[0]["id"]
            pair = (to_id, l.get("label") or "")
            if pair not in seen:
                seen.add(pair)
                out.append({**l, "to": to_id})
        return out

    result: list[dict[str, Any]] = []
    for e in added:
        row = deepcopy(e)
        if row.get("facts"):
            for f in row["facts"]:
                if f.get("related"):
                    resolved = _resolve([{"to": to, "label": f.get("label") or ""} for to in f["related"]], row, "事实") or []
                    f["related"] = [x["to"] for x in resolved]
        if row.get("links") is not None:
            row["links"] = _resolve(row.get("links"), row, "关联") or []
        if row.get("branches") is not None:
            row["branches"] = _resolve(row.get("branches"), row, "分支") or []
        result.append(row)
    return result


def _loses_data(before: dict[str, Any], after: dict[str, Any]) -> bool:
    fields = ("text", "identity", "appearance", "goal", "numbers", "templateName")

    def _vals(e: dict[str, Any]) -> list[str]:
        joined = _PAGE_MARKER.sub("", "\n".join(e.get(k) or "" for k in fields))
        return sorted(v.upper() for v in _VALUE_TOKEN.findall(unicodedata.normalize("NFKC", joined).replace("−", "-")))

    if _vals(before) != _vals(after):
        return True
    if any((before.get(k) or "").strip() and not (after.get(k) or "").strip() for k in fields):
        return True

    def _bindings(e: dict[str, Any]) -> set[str]:
        joined = unicodedata.normalize("NFKC", "\n".join(e.get(k) or "" for k in ("text", "numbers")))
        return {re.sub(r"[\s:]", "", m).upper() for m in _BINDING_TOKEN.findall(joined)}

    if not _bindings(before).issubset(_bindings(after)):
        return True

    def _prose(e: dict[str, Any]) -> str:
        return re.sub(r"【[^】]+】|\s+", "", "".join(e.get(k) or "" for k in fields))

    return len(_prose(before)) > 60 and len(_prose(after)) < len(_prose(before)) * 0.45


def normalize_scene_order(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    scenes = [(i, e) for i, e in enumerate(entries) if e.get("kind") == "场景"]
    if not scenes:
        return entries
    orders = [e.get("order") for _, e in scenes]
    needs_reset = any(not isinstance(o, int) for o in orders) or len(set(orders)) != len(orders)
    if not needs_reset:
        return entries
    ordered = sorted(
        scenes,
        key=lambda pair: (
            pair[1].get("page") if isinstance(pair[1].get("page"), int) else 10**9,
            pair[1].get("order") if isinstance(pair[1].get("order"), int) else 10**9,
            pair[0],
        ),
    )
    next_order = {e["id"]: idx for idx, (_, e) in enumerate(ordered, 1)}
    return [{**e, "order": next_order[e["id"]]} if e["id"] in next_order else e for e in entries]


def _finalize_batches(rows: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    batches: list[list[dict[str, Any]]] = []
    size = 0
    for e in rows:
        if e.get("kind") in ("待核对", "随机表"):
            continue
        text = e.get("text") or ""
        if (
            e.get("kind") not in ("人物", "怪物")
            and not re.search(r"\d|[：:]", text)
            and not e.get("numbers")
            and not e.get("templateName")
            and not e.get("facts")
            and not e.get("identity")
            and not e.get("appearance")
            and not e.get("goal")
            and len(text) < 40
            and "\n" not in text
            and len(e.get("pages") or []) < 2
        ):
            continue
        length = len(json.dumps(e, ensure_ascii=False))
        if (
            not batches
            or size + length > 14000
            or len(batches[-1]) >= 12
            or batches[-1][0].get("bookId") != e.get("bookId")
            or bool(batches[-1][0].get("secret")) != bool(e.get("secret"))
        ):
            batches.append([])
            size = 0
        batches[-1].append(e)
        size += length
    return batches


def collect_templates(entries: list[dict[str, Any]], warnings: list[str]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    templates: dict[str, Any] = {}

    def _aliases(name: str) -> set[str]:
        base = re.sub(r"[\s（）()]", "", name).lower()
        stripped = re.sub(r"[\s（）()]", "", re.sub(r"[\s（(]*[a-z][a-z '’-]*[）)]?$", "", name, flags=re.I)).lower()
        eng_m = re.search(r"[a-z][a-z '’-]*", name, flags=re.I)
        eng = re.sub(r"[\s（）()]", "", eng_m.group(0)).lower() if eng_m else ""
        return {a for a in (base, stripped, eng) if a}

    for e in entries:
        tname = e.get("templateName")
        if not tname or tname in templates:
            continue
        names = _aliases(tname)
        matches = [
            x
            for x in entries
            if x is not e
            and x.get("bookId") == e.get("bookId")
            and x.get("kind") == "怪物"
            and x.get("numbers")
            and (not x.get("secret") or e.get("secret"))
            and (_aliases(x.get("name") or "") & names)
        ]
        if len(matches) == 1:
            e["templateName"] = matches[0]["name"]
        elif len(matches) > 1:
            warnings.append(f"{e.get('name')} 引用的数据模板有多个候选，请核对")

    used = {e["templateName"] for e in entries if e.get("templateName")}
    rows: list[dict[str, Any]] = []
    for e in entries:
        if e.get("kind") == "怪物" and e.get("templateOnly") and e.get("name") not in used:
            if e.get("numbers"):
                templates[e["name"]] = e["numbers"]
                continue
        rows.append(e)
    return templates, rows


def _enrich_dnd(entries: list[dict[str, Any]], templates: dict[str, Any], edition="未指定") -> list[dict[str, Any]]:
    from ..routers import table

    targets = []
    for e in entries:
        is_cand = (e.get("kind") == "人物" and bool(e.get("templateName"))) or e.get("kind") in (
            "怪物",
            "宝藏与物品",
            "规则",
        )
        if not is_cand:
            continue
        text = e.get("text") or ""
        if "【图鉴参考" in text and not text.startswith("待补数据块"):
            continue
        if e.get("kind") in ("人物","怪物") and (edition not in ("2014","2024") or
                (e.get("numbers") and not e.get("templateName")) or e.get("templateName") in templates):
            continue
        lookup_name = e.get("templateName") or e.get("name")
        lookup_kind = "怪物" if e.get("kind") == "人物" else e.get("kind")
        if lookup_name:
            targets.append(table.DndLookupItem(id=e["id"], kind=lookup_kind, name=lookup_name))
    if not targets:
        return entries
    with config.SessionLocal() as db:
        found = table.lookup_edition(table.DndLookupRequest(items=targets), db,edition)["matches"]
    out = []
    for e in entries:
        hit = found.get(e["id"])
        if not hit or (e.get("kind") in ("人物","怪物") and
                (edition not in ("2014","2024") or edition not in hit["source"] or
                 ({"2014","2024"}-{edition}).intersection(re.findall(r"20(?:14|24)",hit["source"])) or
                 (e.get("kind")=="怪物" and e.get("numbers") and not e.get("templateName")))):
            out.append(e)
            continue
        row = deepcopy(e)
        if e.get("kind") in ("人物","怪物"):
            if e.get("templateName"):
                templates.setdefault(e["templateName"],hit["text"])
            else:
                row["numbers"]=hit["text"]
            row["statSource"]="图鉴 · "+hit["source"]+" · "+hit["name"]
            out.append(row)
            continue
        cleaned = re.sub(r"^待补数据块[。：:\s]*", "", row.get("text") or "").strip()
        ref_block = f"【图鉴参考 · {hit['source'] or '本地图鉴'}】\n{hit['text']}"
        row["text"] = f"{cleaned}\n\n{ref_block}".strip() if cleaned else ref_block
        row["tags"] = list(dict.fromkeys([*(row.get("tags") or []), *(hit.get("tags") or [])]))
        if hit["contentType"] == "monster" and not row.get("statSource"):
            row["statSource"] = "本地图鉴"
        out.append(row)
    return out


def _quality_issues(entries: list[dict[str, Any]], system: str) -> list[str]:
    from ..routers import table

    tools = table.tools_for(system)
    issues: list[str] = []
    by_id = {e["id"]: e for e in entries}
    for e in entries:
        name = e.get("name") or "未命名"
        kind = e.get("kind") or ""
        if kind == "待核对":
            issues.append(f"{name} · 分类或正文待核对")
        if tools.get(kind, {}).get("gated") and not (e.get("disclosure") or "").strip():
            issues.append(f"{name} · 缺少披露条件")
        for field in ("links", "branches"):
            for edge in e.get(field) or []:
                if edge.get("to") not in by_id:
                    issues.append(f"{name} · 存在无效关联目标")
    return list(dict.fromkeys(issues))


def _load_task(db, owner: str, task_id: str) -> dict[str, Any]:
    _schema(db)
    row = db.execute(
        "SELECT body FROM direct_prep_tasks WHERE owner=? AND id=?", (owner, task_id)
    ).fetchone()
    if not row:
        raise HTTPException(404, "找不到该 AI 解析任务。")
    return json.loads(row[0])


def _save_task(db, owner: str, task: dict[str, Any]) -> None:
    db.execute(
        "INSERT OR REPLACE INTO direct_prep_tasks(owner, id, request, body) VALUES (?,?,?,?)",
        (owner, task["id"], task["request_id"], json.dumps(task, ensure_ascii=False)),
    )


def _read_module(db, owner: str, module_id: str) -> dict[str, Any]:
    row = db.execute(
        "SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?", (owner, module_id)
    ).fetchone()
    if not row:
        raise HTTPException(404, "找不到目标模组。")
    return json.loads(row[0])


def _total_steps(task: dict[str, Any]) -> int:
    has_skeleton = any(e.get("kind") == "场景" for e in task.get("entries") or [])
    return (
        len(task["batches"])
        + len(task["parts"])
        + len(task["proof_parts"])
        + len(task.get("finalize_batches") or [])
        + (1 if (task.get("stage") in ("finalize", "skeleton", "completed") and has_skeleton) else 0)
    )


def _completed_steps(task: dict[str, Any]) -> int:
    return (
        task["indexed"]
        + len(task["rows"])
        + task["checked"]
        + task.get("finalized", 0)
        + (1 if task.get("skeleton_done") else 0)
    )


def _prepare_module_payload(module: dict[str, Any], entries: list[dict[str, Any]], title: str | None = None) -> dict[str, Any]:
    return {
        "id": module["id"],
        "title": title if title is not None else (module.get("title") or ""),
        "system": module["system"],
        "entries": entries,
    }


def _build_step_packet(task: dict[str, Any]) -> dict[str, Any] | None:
    from ..routers import table

    stage = task["stage"]
    system = task["system"]
    if stage == "index":
        i = task["indexed"]
        text = task["batches"][i]
        req = table.ParseRequest(
            module=table.Module(**_prepare_module_payload(task["module_meta"], [])),
            prompts={},
            text=text,
            index=task["index"],
        )
        instructions = table.INDEX_GUIDE + '已有索引仅供统一命名，输出本批涉及的实体。只返回{"entities":[{"kind":"人物","name":"全名","aliases":["简称"]}]}。'
        data = {"source": text, "prior": table.relevant_index(req)}
        schema = table.PrepIndex.model_json_schema()
        label = f"第 1 步 · 建立索引 {i + 1}/{len(task['batches'])}"
    elif stage == "extract":
        i = len(task["rows"])
        part = task["parts"][i]
        req = table.ParseRequest(
            module=table.Module(**_prepare_module_payload(task["module_meta"], [], title=part.get("title") or task["module_meta"].get("title") or "")),
            prompts={},
            text=part["text"],
            index=task["index"],
            focus="all",
        )
        instructions = table.extraction_prompt(system, "all")
        if not (task["module_meta"].get("title") or "").strip():
            instructions += "\n如开头明确给出模组总标题，在 JSON 顶层增加 suggestedTitle，逐字摘取标题。不得用章节名或自行拟名，无法确认则省略。"
        markers = table.timeline_markers(part["text"])
        data = {"title": req.module.title, "source": part["text"], "index": table.relevant_index(req)}
        if markers:
            data["timeline"] = markers
            instructions += "\n原文时间表的每个timeline标题都须单建事件，逐字复制when，按原表依次编号。不要虚构日期或把可能的结局当成已发生事件。"
        schema = table.Entries.model_json_schema()
        label = f"第 2 步 · 综合提取 {i + 1}/{len(task['parts'])} · {part.get('title') or ''}".strip()
    elif stage == "proof":
        i = task["checked"]
        part = task["proof_parts"][i]
        notes = _proof_notes_for_part(task, part, i)
        req = table.ParseRequest(
            module=table.Module(**_prepare_module_payload(task["module_meta"], notes, title=part.get("title") or task["module_meta"].get("title") or "")),
            prompts={},
            text=part["text"],
            index=task["index"],
        )
        tools = table.tools_for(system)
        missing = [idx for idx, e in enumerate(notes, 1) if tools.get(e.get("kind"), {}).get("gated") and not e.get("disclosure")]
        grades = "直接、成功" if system == "dnd" else "直接、成功、困难成功、极难成功、大成功"
        instructions = (
            table.PROOF_GUIDE.replace("{grades}", grades)
            + '\n只返回{"exposures":[{"ref":1,"quote":"原文依据","disclosure":"[直接]进入房间→看见桌子"}],'
            '"additions":[{"page":4,"quote":"原文连续逐字短引","kind":"规则","name":"原条目名或新名称",'
            '"disclosure":"[直接]满足的条件→能感知的事实"}],"warnings":[]}。'
            "没有遗漏返回空数组，页码整数，无页码省略。以索引为准，优先复用已有条目名。quote须独立可理解，不得改写，披露条件无依据则省略。"
        )
        data = {
            "source": part["text"],
            "missing": missing,
            "targets": table.missing_targets(req.module.entries, part["text"], system),
            "notes": [
                {k: v for k, v in e.items() if k not in ("id", "sources", "quote", "pages") and v is not None} | {"ref": idx}
                for idx, e in enumerate(notes, 1)
            ],
            "index": table.relevant_index(req),
        }
        schema = table.Proofread.model_json_schema()
        label = f"第 4 步 · 核对原文 {i + 1}/{len(task['proof_parts'])}"
    elif stage == "finalize":
        i = task["finalized"]
        batch = task["finalize_batches"][i]
        refs = {e["id"]: f"E{idx}" for idx, e in enumerate(batch, 1)}
        records = []
        for e in batch:
            row = {k: v for k, v in deepcopy(e).items() if k != "id" and v is not None}
            row["ref"] = refs[e["id"]]
            for field in ("links", "branches"):
                for edge in row.get(field) or []:
                    edge["to"] = refs.get(edge["to"], "")
            records.append(row)
        profiles = "\n".join(
            " ".join(x or "" for x in (e.get("identity"), e.get("text"), e.get("templateName")))
            for e in batch
            if e.get("kind") in ("人物", "怪物")
        )
        candidates = sorted(
            {
                e["name"]
                for e in task["linked"]
                if e.get("bookId") == batch[0].get("bookId")
                and (not e.get("secret") or batch[0].get("secret"))
                and e.get("kind") == "怪物"
                and (e.get("numbers") or re.search(r"护甲等级|生命值|HP", e.get("text") or ""))
                and e.get("name") in profiles
                and not any(x["id"] == e["id"] for x in batch)
            }
        )[:50]
        instructions = table.review_guide(system) + prep_core.PROMPTS["finalize"]
        data = {
            "title": task["module_meta"].get("title") or "",
            "instruction": prep_core.PROMPTS["finalize"],
            "entries": records,
            "source": json.dumps({"同书其他批次数值模板候选": candidates}, ensure_ascii=False) if candidates else "",
        }
        schema = table.Review.model_json_schema()
        label = f"第 5 步 · 最终整理 {i + 1}/{len(task['finalize_batches'])}"
    elif stage == "skeleton":
        entries = task["entries"]
        refs = {e["id"]: f"E{idx}" for idx, e in enumerate(entries, 1)}
        records = []
        for e in entries:
            row = {k: v for k, v in deepcopy(e).items() if k != "id" and v is not None}
            row["ref"] = refs[e["id"]]
            for field in ("links", "branches"):
                for edge in row.get(field) or []:
                    edge["to"] = refs.get(edge["to"], "")
            records.append(row)
        instructions = table.review_guide(system) + prep_core.PROMPTS["skeleton"]
        data = {
            "title": task["module_meta"].get("title") or "",
            "instruction": prep_core.PROMPTS["skeleton"],
            "entries": records,
            "source": "",
        }
        schema = table.Review.model_json_schema()
        label = "第 6 步 · 自动整理场景骨架"
    else:
        return None
    instructions += "\n仅依原文修复，不润色、创作、缩写或改动原作矛盾。规则按原文区分。披露为[直接]前提→内容或[成功]检定→内容。怪物数据块必须逐行保留各字段、完整骰式和每项能力原有条件、动作、限制及持续时间，按【特性】【动作】【反应】等分节；同页不同怪物分开，变体仅记录明确差异。"
    if not task.get("pending_id"):
        task["pending_id"] = str(uuid4())
    return {
        "request_id": task["pending_id"],
        "stage": stage,
        "label": label,
        "instructions": instructions,
        "schema": schema,
        "data": data,
    }


def _proof_notes_for_part(task: dict[str, Any], part: dict[str, Any], _index: int) -> list[dict[str, Any]]:
    combined = task.get("combined") or []
    rows = [
        row
        for j, batch in enumerate(task["rows"])
        if task["parts"][j].get("group") == part.get("group")
        for row in batch
    ]
    pages = {int(n) for n in re.findall(r"【第(\d+)页】", part["text"])}
    index_entities = task["index"]
    notes = []
    for e in combined:
        in_book = e.get("bookId") == part.get("bookId")
        name_hit = e.get("name") in part["text"] or bool(set(e.get("pages") or []) & pages) or e.get("page") in pages or any(
            ent.get("kind") == e.get("kind")
            and ent.get("name") == e.get("name")
            and any(a and a in part["text"] for a in ent.get("aliases") or [])
            for ent in index_entities
        )
        row_hit = any(
            r.get("kind") == e.get("kind") and r.get("name") == e.get("name") and r.get("bookId") == e.get("bookId")
            for r in rows
        ) and (not pages or not e.get("pages") or any(p in pages for p in e["pages"]))
        if (in_book and name_hit) or row_hit:
            notes.append(e)
    return notes


def _apply_step_result(task: dict[str, Any], stage: str, raw_result: Any) -> None:
    from ..routers import table

    system = task["system"]
    tools = table.tools_for(system)
    if stage == "index":
        result = table.PrepIndex.model_validate(raw_result)
        compact = re.sub(r"\s+", "", task["batches"][task["indexed"]])
        prior_names = {e["name"] for e in task["index"]}
        for ent in result.entities:
            if re.sub(r"\s+", "", ent.name) not in compact and ent.name not in prior_names:
                continue
            aliases = [a for a in ent.aliases if a.strip() and re.sub(r"\s+", "", a) in compact]
            existing = next((x for x in task["index"] if x["name"] == ent.name and x["kind"] == ent.kind), None)
            if existing:
                existing["aliases"] = list(dict.fromkeys([*existing["aliases"], *aliases]))
            else:
                task["index"].append({"kind": ent.kind, "name": ent.name, "aliases": aliases})
        task["warnings"].extend(result.warnings or [])
        task["indexed"] += 1
        if task["indexed"] >= len(task["batches"]):
            task["stage"] = "extract"
    elif stage == "extract":
        result = table.Entries.model_validate(raw_result)
        i = len(task["rows"])
        part = task["parts"][i]
        idx_models = [table.EntityName(**x) for x in task["index"]]
        table.canonicalize(result.entries, idx_models)
        pages = table.source_pages(part["text"])
        if i == 0 and not (task["module_meta"].get("title") or "").strip() and result.suggestedTitle and result.suggestedTitle in part["text"]:
            task["suggested_title"] = result.suggestedTitle
        rows = []
        for item in result.entries:
            item.id = uuid4().hex
            item.secret = bool(item.secret or item.kind != "导入")
            nk = table.normalize_kind(item.kind, system, tools)
            if nk != item.kind:
                item.kind = nk
            if item.kind not in tools and item.kind != "待核对":
                task["warnings"].append(f"{item.name} 分类无法识别，保留待核对")
                item.kind = "待核对"
            table.validate_sources(item, pages, task["warnings"])
            table.validate_facts(item, pages, task["warnings"])
            unverified = (item.text, item.numbers)
            table.verify_stat_source(item, pages, task["warnings"])
            if unverified != (item.text, item.numbers):
                task.setdefault("quarantine",[]).append(dict(name=item.name,page=item.page,text=unverified[0],numbers=unverified[1]))
            if item.disclosure:
                item.disclosure = re.sub(r"【(直接|成功|困难成功|极难成功|大成功)】", r"[\1]", item.disclosure)
                item.disclosure = item.disclosure.replace("[普通成功]", "[成功]")
                if not table.valid_gates(item.disclosure, system):
                    task["warnings"].append(f"{item.name} 的披露条件需要核对")
            d = item.model_dump(exclude_none=True)
            d["bookId"] = part.get("bookId")
            d["sources"] = _entry_sources(d, part)
            if d.get("numbers"):
                d["statSource"] = "模组提取"
            if d.get("kind") == "待核对":
                d["name"] = f"待核对 · 第 {i + 1} 段"
            rows.append(d)
        if len(task["parts"]) > 1:
            for e in rows:
                if e.get("kind") != "待核对" and not any(x["name"] == e["name"] and x["kind"] == e["kind"] for x in task["index"]):
                    task["index"].append({"kind": e["kind"], "name": e["name"], "aliases": []})
        task["warnings"].extend(result.warnings or [])
        task["rows"].append(rows)
        if len(task["rows"]) >= len(task["parts"]):
            all_rows = [e for batch in task["rows"] for e in batch]
            task["combined"] = merge_parsed(all_rows, [], system)
            task["stage"] = "proof" if task["proof_parts"] else "finalize"
            if task["stage"] == "finalize":
                _enter_finalize(task)
    elif stage == "proof":
        result = table.Proofread.model_validate(raw_result)
        i = task["checked"]
        part = task["proof_parts"][i]
        notes = _proof_notes_for_part(task, part, i)
        if not notes:
            task["warnings"].append(f"第 {i + 1} 段未提取到内容。")
        pages = table.source_pages(part["text"])
        all_rows = [e for batch in task["rows"] for e in batch]
        for rule in result.exposures:
            if not (1 <= rule.ref <= len(notes)):
                continue
            target_id = notes[rule.ref - 1]["id"]
            for e in all_rows:
                if e["id"] == target_id:
                    existing_lines = [x for x in (e.get("disclosure") or "").splitlines() if x]
                    if rule.disclosure not in existing_lines:
                        e["disclosure"] = "\n".join([*existing_lines, rule.disclosure])
        combined = task.get("combined") or []
        for add in result.additions:
            quote = re.sub(r"\s+", "", add.quote)
            matches = [p for p, body in pages.items() if quote and quote in body]
            page = add.page if add.page is not None else (matches[0] if len(matches) == 1 else None)
            if page not in matches or add.kind not in tools:
                continue
            match = next((e for e in combined if e.get("name") == add.name and e.get("kind") == add.kind and e.get("bookId") == part.get("bookId")), None)
            if match is None:
                match = next((e for e in combined if e.get("name") == add.name and e.get("bookId") == part.get("bookId")), None)
            name = f"{add.name} · {add.kind}" if match and match.get("kind") != add.kind else add.name
            item = {
                "id": uuid4().hex,
                "kind": add.kind,
                "name": name,
                "text": add.quote,
                "quote": add.quote,
                "page": page,
                "bookId": part.get("bookId"),
                "secret": add.kind != "导入",
            }
            if add.disclosure:
                item["disclosure"] = add.disclosure
            item["sources"] = _entry_sources(item, part)
            task["supplements"].append(item)
        task["warnings"].extend(result.warnings or [])
        task["checked"] += 1
        if task["checked"] >= len(task["proof_parts"]):
            _enter_finalize(task)
    elif stage == "finalize":
        result = table.Review.model_validate(raw_result)
        i = task["finalized"]
        batch = task["finalize_batches"][i]
        refs = {f"E{idx}": e["id"] for idx, e in enumerate(batch, 1)}
        task["warnings"].extend(result.warnings or [])
        fields = ("text", "identity", "appearance", "goal", "numbers", "templateName")
        by_id = {e["id"]: e for e in task["entries"]}
        for c in result.changes:
            eid = refs.get(c.ref)
            if not eid or eid not in by_id:
                continue
            old = by_id[eid]
            nxt = deepcopy(old)
            for k in fields:
                val = getattr(c, k, None)
                if isinstance(val, str):
                    nxt[k] = _PAGE_MARKER.sub("", val).strip()
            if c.kind in ("人物", "怪物") and old.get("kind") in ("人物", "怪物") and c.kind in tools:
                nxt["kind"] = c.kind
            if nxt.get("kind") == "怪物" and isinstance(c.templateOnly, bool):
                nxt["templateOnly"] = c.templateOnly
            if _loses_data(old, nxt):
                task["warnings"].append(f"{old.get('name')} 整理结果存在数值或正文缺失风险，已保留原稿")
                continue
            by_id[eid] = nxt
        task["entries"] = list(by_id.values())
        task["finalized"] += 1
        if task["finalized"] >= len(task["finalize_batches"]):
            _enter_skeleton(task)
    elif stage == "skeleton":
        result = table.Review.model_validate(raw_result)
        entries = task["entries"]
        refs = {f"E{idx}": e["id"] for idx, e in enumerate(entries, 1)}
        by_id = {e["id"]: e for e in entries}
        task["warnings"].extend(f"场景骨架 · {w}" for w in (result.warnings or []))
        for c in result.changes:
            eid = refs.get(c.ref)
            if not eid or eid not in by_id:
                continue
            old = by_id[eid]
            nxt = deepcopy(old)
            if isinstance(c.order, int):
                nxt["order"] = c.order
            if isinstance(c.is_global, bool):
                nxt["global"] = c.is_global
            for field in ("links", "branches"):
                incoming = getattr(c, field, None)
                if not incoming:
                    continue
                edges = list(old.get(field) or [])
                for edge in incoming:
                    to_id = refs.get(edge.to)
                    if not to_id or to_id == eid:
                        continue
                    pair = {"to": to_id, "label": edge.label}
                    if pair not in edges:
                        edges.append(pair)
                nxt[field] = edges
            by_id[eid] = nxt
        task["entries"] = normalize_scene_order(list(by_id.values()))
        task["skeleton_done"] = True
        task["stage"] = "saving"
    task["pending_id"] = None


def _enter_finalize(task: dict[str, Any]) -> None:
    all_rows = [e for batch in task["rows"] for e in batch]
    raw = merge_parsed(all_rows, task["supplements"], task["system"])
    task["raw_snapshot"] = deepcopy(raw)
    unresolved: list[str] = []
    linked = resolve_links(raw, task["system"], unresolved)
    task["warnings"].extend(unresolved)
    task["linked"] = linked
    task["entries"] = [{**deepcopy(e), "text": _PAGE_MARKER.sub("", e.get("text") or "").strip()} for e in linked]
    task["finalize_batches"] = _finalize_batches(task["entries"])
    task["finalized"] = 0
    if task["finalize_batches"]:
        task["stage"] = "finalize"
    else:
        _enter_skeleton(task)


def _enter_skeleton(task: dict[str, Any]) -> None:
    warnings: list[str] = []
    templates, rows = collect_templates(task["entries"], warnings)
    task["warnings"].extend(warnings)
    task["templates"] = templates
    retained = {e["id"] for e in rows}
    for orig in task.get("linked") or []:
        if orig["id"] not in retained and orig.get("name") not in templates:
            rows.append(deepcopy(orig))
            task["warnings"].append(f"{orig.get('name')} 整理后缺少条目，已恢复原稿")
    task["entries"] = normalize_scene_order(rows)
    if any(e.get("kind") == "场景" for e in task["entries"]):
        task["stage"] = "skeleton"
    else:
        task["skeleton_done"] = True
        task["stage"] = "saving"


def _finish_and_save(db, user, task: dict[str, Any]) -> None:
    from ..routers import table_data
    if not task["entries"]:
        raise HTTPException(422, "未提取到条目，请检查原文。")
    entries = task["entries"]
    if task["system"] == "dnd":
        try:
            entries = _enrich_dnd(entries, task.setdefault("templates",{}),task.get("edition"))
        except Exception as exc:  # noqa: BLE001
            log.warning("DND lookup skipped during direct parse: %s", type(exc).__name__)
    report = list(
        dict.fromkeys(
            [*(w.strip() for w in task["warnings"] if isinstance(w, str) and w.strip()), *_quality_issues(entries, task["system"])]
        )
    )
    module = _read_module(db, user.id, task["module_id"])
    if module.get("entries"):
        raise HTTPException(409, "目标模组已有条目，为避免覆盖已停止写入。")
    if _collect_parts(module)!=task["parts"]:
        raise HTTPException(409,"解析期间原文发生变化，已停止写入。")
    module["entries"] = entries
    if task.get("templates"):
        module["templates"] = task["templates"]
    module["prepReport"] = report
    module["prepOriginal"] = task.get("raw_snapshot") or []
    for asset in module.get("assets") or []:
        if asset.get("originalCrop") and not asset.get("entryId"):
            matches=[e["id"] for e in entries if e["name"]==asset.get("suggested")]
            if len(matches)==1:
                asset.update(entryId=matches[0],unlinked=False)
    fidelity.freeze(module,report)
    module["fidelity"]["quarantine"]=task.get("quarantine",[])
    task["acceptance"]=module["fidelity"]["state"]
    module.pop("prep", None)
    if not (module.get("title") or "").strip() and task.get("suggested_title"):
        module["title"] = task["suggested_title"]
    db.execute(
        "UPDATE library SET body=? WHERE owner=? AND kind='modules' AND id=?",
        (json.dumps(module, ensure_ascii=False), user.id, module["id"]),
    )
    task["entries"] = entries
    db.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)",(user.id,table_data.revision(db,user.id)+1))
    task["report"] = module["prepReport"]
    task["state"] = "completed"
    task["stage"] = "completed"
    task["finished_at"] = time.time()


def status_view(task: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {
        "task_id": task["id"],
        "module": task["module_id"],
        "mode": task["mode"],
        "state": task["state"],
        "stage": task["stage"],
        "completed_steps": _completed_steps(task),
        "total_steps": _total_steps(task),
        "entries_count": len(task.get("entries") or []),
        "report": task.get("report") if task["state"] == "completed" else None,
        "error": task.get("error"),
    }
    if task["state"]=="completed":
        out.update(acceptance=task.get("acceptance"),next_action="review_check")
    if task["mode"] == "mcp" and task["state"] == "active":
        out["next_step"] = _build_step_packet(task)
    return out


async def _run_app_worker(user, task_id: str) -> None:
    from ..routers import table, table_data

    try:
        while True:
            with closing(table_data.connect()) as db, db:
                task = _load_task(db, user.id, task_id)
                if task["state"] != "active":
                    return
                if task["stage"] == "saving":
                    _finish_and_save(db, user, task)
                    _save_task(db, user.id, task)
                    return
                step = _build_step_packet(task)
                if step is None:
                    task["stage"] = "saving"
                    _finish_and_save(db, user, task)
                    _save_task(db, user.id, task)
                    return
                _save_task(db, user.id, task)
                cfg = table.resolve_model(table.read_model("prep"))
                req = table.ParseRequest(
                    module=table.Module(**_prepare_module_payload(task["module_meta"], [])),
                    prompts={},
                    text=step["data"].get("source") or step["instructions"],
                )
                model_cls = {
                    "index": table.PrepIndex,
                    "extract": table.Entries,
                    "proof": table.Proofread,
                    "finalize": table.Review,
                    "skeleton": table.Review,
                }[step["stage"]]
            try:
                answer = await table.ask(req, step["instructions"], step["data"], model_cls, approved_config=cfg)
                payload = answer.model_dump(by_alias=True, exclude_none=True)
            except Exception as exc:
                if step["stage"] in ("finalize", "skeleton"):
                    with closing(table_data.connect()) as db, db:
                        task = _load_task(db, user.id, task_id)
                        task["warnings"].append(f"{step['label']}未完成（已保留前一步结果）：{exc}")
                        if step["stage"] == "finalize":
                            task["finalized"] += 1
                            if task["finalized"] >= len(task["finalize_batches"]):
                                _enter_skeleton(task)
                        else:
                            task["skeleton_done"] = True
                            task["stage"] = "saving"
                        task["pending_id"] = None
                        _save_task(db, user.id, task)
                    continue
                raise
            with closing(table_data.connect()) as db, db:
                task = _load_task(db, user.id, task_id)
                if task["state"] != "active":
                    return
                _apply_step_result(task, step["stage"], payload)
                if task["stage"] == "saving":
                    _finish_and_save(db, user, task)
                _save_task(db, user.id, task)
                if task["state"] == "completed":
                    return
    except Exception as exc:  # noqa: BLE001
        log.warning("Direct parse worker failed for %s: %s", task_id, type(exc).__name__)
        with closing(table_data.connect()) as db, db:
            task = _load_task(db, user.id, task_id)
            task["state"] = "failed"
            task["error"] = str(exc)[:300]
            _save_task(db, user.id, task)
    finally:
        if workers.get(task_id) is asyncio.current_task():
            workers.pop(task_id, None)


def app_model_configured() -> bool:
    """Return whether the global 'prep' model is configured without exposing credentials."""
    from ..routers import table

    try:
        cfg = table.resolve_model(table.read_model("prep"))
    except Exception:  # noqa: BLE001
        return False
    return bool(cfg.get("model") and cfg.get("baseUrl"))


def spawn(user, task_id: str) -> None:
    if task_id not in workers:
        workers[task_id] = asyncio.create_task(_run_app_worker(user, task_id))


def start(user, body: ParseStart, *, launch_worker: bool = True) -> dict[str, Any]:
    from ..routers import table, table_data

    if body.mode == "app" and not body.confirm_model:
        raise HTTPException(422, "使用程序设定的备团模型会消耗额度，请先确认并传入 confirm_model=true。")
    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        _schema(db)
        existing = db.execute(
            "SELECT body FROM direct_prep_tasks WHERE owner=? AND request=?",
            (user.id, str(body.request_id)),
        ).fetchone()
        if existing:
            task = json.loads(existing[0])
            if task["module_id"] != body.module or task["mode"] != body.mode:
                raise HTTPException(409, "请求编号已用于其他解析任务。")
            return status_view(task)
        if table_data.revision(db, user.id) != body.revision:
            raise HTTPException(409, "备团库已变化，请刷新后重试。")
        module = _read_module(db, user.id, body.module)
        if module.get("system") not in ("coc", "dnd"):
            raise HTTPException(422, "当前仅支持 CoC 或 D&D 模组。")
        if module.get("entries"):
            raise HTTPException(
                409,
                "已有条目的模组禁止覆盖运行完整 AI 解析。请先新建或重命名导出一个新模组（如用 import_book / import_source）再解析。",
            )
        if module.get("fidelity"):
            missing=list(fidelity.pending(module,False))
            if missing:
                raise HTTPException(409, "请先 review_pages：" + "、".join(missing[:6]))
        parts = _collect_parts(module)
        if not parts:
            raise HTTPException(422, "模组暂无原文，请先导入原文后再解析。")
        if body.mode == "app":
            cfg = table.resolve_model(table.read_model("prep"))
            if not cfg.get("model") or not cfg.get("baseUrl"):
                raise HTTPException(409, "请先在全局设置中配置备团模型。")
        batches = _index_batches(parts)
        task = {
            "id": str(uuid4()),
            "request_id": str(body.request_id),
            "module_id": module["id"],
            "module_meta": {"id": module["id"], "title": module.get("title") or "", "system": module["system"]},
            "system": module["system"],
            "mode": body.mode,
            "state": "active",
            "stage": "index" if batches else "extract",
            "parts": parts,
            "edition":module.get("fidelity",{}).get("edition","未指定"),
            "batches": batches,
            "indexed": 0,
            "index": [],
            "rows": [],
            "proof_parts": _proof_parts(parts),
            "checked": 0,
            "supplements": [],
            "warnings": [],
            "entries": [],
            "finalize_batches": [],
            "finalized": 0,
            "skeleton_done": False,
            "pending_id": None,
            "created_at": time.time(),
        }
        if body.mode == "mcp":
            _build_step_packet(task)
        _save_task(db, user.id, task)
    if body.mode == "app" and launch_worker:
        spawn(user, task["id"])
    return status_view(task)


def status(user, body: ParseStatus) -> dict[str, Any]:
    from ..routers import table_data

    with closing(table_data.connect()) as db:
        return status_view(_load_task(db, user.id, body.task_id))


def _missing_template_sections(entry: dict[str, Any], tools: dict[str, Any]) -> list[str]:
    kind = entry.get("kind") or ""
    if kind not in ("怪物", "人物", "场景"):
        return []
    tool = tools.get(kind) or {}
    labels = [s.get("label") for s in (tool.get("sections") or []) if s.get("label")]
    if not labels:
        return []
    text = entry.get("text") or ""
    return [] if any(f"【{label}】" in text for label in labels) else labels


def _check_mcp_quality(task: dict[str, Any], stage: str, raw: Any) -> None:
    """MCP-only anti-laziness guards. Never called in mode='app' or Prep.tsx."""
    from ..routers import table

    system = task["system"]
    tools = table.tools_for(system)
    if stage == "extract":
        entries = raw.get("entries") if isinstance(raw, dict) else None
        if isinstance(entries, list):
            bad = []
            for e in entries:
                if not isinstance(e, dict):
                    continue
                labels = _missing_template_sections(e, tools)
                if labels:
                    hint = "、".join(f"【{x}】" for x in labels[:4])
                    bad.append(f"{e.get('kind')}「{e.get('name')}」（需按模板分节，如 {hint}）")
            if bad:
                raise HTTPException(
                    422,
                    "提取结果未按模板分节，请沿用原 request_id 补齐后重交：" + "；".join(bad[:5]),
                )
    elif stage == "proof":
        if not isinstance(raw, dict):
            return
        if raw.get("exposures") or raw.get("additions") or raw.get("warnings"):
            return
        i = task["checked"]
        part = task["proof_parts"][i]
        notes = _proof_notes_for_part(task, part, i)
        missing = [
            e.get("name")
            for e in notes
            if tools.get(e.get("kind"), {}).get("gated") and not (e.get("disclosure") or "").strip()
        ]
        if missing:
            raise HTTPException(
                422,
                "校对不能直接交空结果：本段存在缺少披露条件的条目（"
                + "、".join(str(n) for n in missing[:6])
                + "）。请补填 exposures，或在 warnings 中说明原文确实无依据。",
            )
    elif stage == "finalize":
        if not isinstance(raw, dict):
            return
        if raw.get("changes") or raw.get("warnings"):
            return
        batch = task["finalize_batches"][task["finalized"]]
        lacking = [
            f"{e.get('kind')}「{e.get('name')}」"
            for e in batch
            if _missing_template_sections(e, tools)
            or (e.get("kind") == "怪物" and not (e.get("numbers") or "").strip() and not (e.get("templateName") or "").strip())
        ]
        if lacking:
            raise HTTPException(
                422,
                "最终整理不能直接交空 changes：以下条目仍缺模板分节或怪物战斗数据/templateName（"
                + "、".join(lacking[:6])
                + "）。请补齐修改，或在 warnings 中逐项说明原文确实缺失。",
            )


def submit(user, body: ParseSubmit) -> dict[str, Any]:
    from ..routers import table_data

    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        task = _load_task(db, user.id, body.task_id)
        if task["mode"] != "mcp":
            raise HTTPException(409, "仅 mode=mcp 的解析任务需要手动提交步骤结果。")
        if task["state"] == "completed":
            return status_view(task)
        if task["state"] != "active":
            raise HTTPException(409, "任务已结束或失败，不能继续提交。")
        if task.get("pending_id") != str(body.request_id):
            raise HTTPException(409, "请求编号与当前步骤不匹配，请先查询 parse_status。")
        try:
            raw = json.loads(body.draft)
        except ValueError as exc:
            raise HTTPException(422, "draft 必须是有效的 JSON 字符串。") from exc
        _check_mcp_quality(task, task["stage"], raw)
        try:
            _apply_step_result(task, task["stage"], raw)
        except ValidationError as exc:
            locs = "、".join(".".join(map(str, err["loc"])) for err in exc.errors()[:4])
            raise HTTPException(422, f"结果格式不符合当前步骤 schema（{locs}），请沿用原 request_id 修正重交。") from exc
        if task["stage"] == "saving":
            _finish_and_save(db, user, task)
        elif task["state"] == "active":
            _build_step_packet(task)
        _save_task(db, user.id, task)
        return status_view(task)
