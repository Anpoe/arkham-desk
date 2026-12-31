"""Evidence-bound preparation. The book, extraction and corrections remain distinct."""

from __future__ import annotations

import json
import re
from collections import Counter
from contextlib import closing
from copy import deepcopy
from difflib import SequenceMatcher
from typing import Literal
from types import SimpleNamespace
from . import prep_quality

from fastapi import HTTPException
from pydantic import Field

from . import prep_tasks as tasks
from .prep_visual import Region

MARK = re.compile(r"(?m)^【第(\d+)页】")
DIGITS = re.compile(r"[+-]?\d+(?:[dD]\d+)?")
RISK = re.compile(
    r"(?i)Appendix\s+[A-Z]\b|附录\s*[甲乙丙丁一二三四五六七八九A-Z\d]|(?:see|见|pg\.?|p\.)\s*(?:page\s*)?\d+"
)
IMAGE = {"插画", "地图", "混排", "玩家材料", "封面"}
TYPES = Literal[
    "正文",
    "数据块",
    "表格",
    "公共规则",
    "插画",
    "地图",
    "混排",
    "玩家材料",
    "封面",
    "空白",
    "无关",
    "无法识别",
]


def require(ok, message, code=422):
    if not ok:
        raise HTTPException(code, message)


class Plan(tasks.Strict):
    """按全书物理页码分页调查，先读目录、总览和附录。可只查目标篇章。"""

    book_id: str = Field(min_length=1, max_length=200)
    first: int = Field(1, ge=1)
    limit: int = Field(40, ge=1, le=100)


class Target(tasks.Strict):
    module: str = Field(min_length=1, max_length=128)


class Write(Target):
    revision: int = Field(ge=0)


class Correction(tasks.Strict):
    before: str = Field(max_length=16000)
    after: str = Field(min_length=1, max_length=16000)
    reason: Literal["错字", "断行", "双栏", "表格", "缺字", "扫描转录"]
    evidence: str = Field(
        min_length=2, max_length=200, description="对照原页图的位置，如右栏第二段。不可翻译或概括。"
    )


class Reference(tasks.Strict):
    anchor: str = Field(min_length=1, max_length=200)
    target: int | None = Field(None, ge=1)
    kind: Literal["地图", "规则", "怪物", "物品", "其他"] = "其他"
    note: str = Field("", max_length=150)


class Page(tasks.Strict):
    page: int = Field(ge=1)
    kind: TYPES
    chapter: str = Field(min_length=1, max_length=150)
    reason: str = Field("", max_length=300)
    seen_image: bool = False
    corrections: list[Correction] = Field(default_factory=list, max_length=100)
    references: list[Reference] = Field(default_factory=list, max_length=100)
    image: bool = False


class Pages(Write):
    """按页提交读页结果。新附录可直接加入。替换同页时必须以原始文字为基准提供全部校正。"""

    pages: list[Page] = Field(min_length=1, max_length=100)
    ranges: list[tuple[int, int]] | None = Field(
        None, max_length=100, description="目标篇章完整闭区间，可含插画和附录。"
    )
    edition: Literal["2014", "2024", "未指定"] = "未指定"


class Picture(Region):
    page: int = Field(ge=1)
    role: Literal["主持人", "玩家", "区域", "战斗", "地下城", "示意", "未分类"] = "未分类"


class Art(Write):
    """使用同一连接 visual_preflight 的原页，在原图归一化坐标裁切。仅主持可见。"""

    visual_id: str
    regions: list[Picture] = Field(min_length=1, max_length=40)


class Inspect(Target):
    """读取检查清单与下一步。指定 page 查看原文和校正差异。"""

    page: int | None = Field(None, ge=1)
    offset: int = Field(0, ge=0)


class Fix(Write):
    """只修改一个问题。quote 必须为对应页连续原文。数值与能力按行提取，不接受改写正文。"""

    entry: str = Field(min_length=1, max_length=128)
    field: Literal["numbers", "branch", "disclosure", "no_disclosure", "verify", "typo", "bind"]
    page: int = Field(ge=1)
    quote: str = Field(min_length=1, max_length=24000)
    before: str = Field("", max_length=24000)
    value: str = Field("", max_length=24000)
    target: str = Field("", max_length=200)
    reason: str = Field(min_length=2, max_length=240)


class Adopt(Write):
    """明确授权后为旧模组建立当前快照，不改旧正文，不将快照冒充首次解析结果。"""

    confirm: Literal[True]


class Restore(Write):
    """仅回退最近一次局部修复，发现后续人工改动时拒绝覆盖。"""

    confirm: Literal[True]


MODELS = dict(
    review_adopt=Adopt,
    review_plan=Plan,
    review_pages=Pages,
    review_assets=Art,
    review_check=Inspect,
    review_fix=Fix,
    review_restore=Restore,
)


def book(user, book_id, pages):
    from ..config import SessionLocal
    from ..routers.books.pages import get_page_text
    from ..mcp_server.tools.library import load_book
    from ..mcp_server.tools import ToolContext

    with SessionLocal() as session:
        count = load_book(ToolContext(user, {}, session), book_id)["page_count"]
        require(count and min(pages) > 0 and min(pages) <= count, "无效的资料库页码。")
        return count, {
            str(n): get_page_text(book_id=book_id, page_num=n, current_user=user, db=session)[
                "text"
            ]
            or ""
            for n in pages
            if n <= count
        }


def flags(s):
    out = []
    if not s.strip():
        out.append("无文字")
    elif len(s.strip()) < 45:
        out.append("文字稀少")
    if re.search(r"�|[\x00-\x08]|[Oo0_]{6}|(?:^.\n){5}", s, re.M):
        out.append("疑似乱码")
    if len(re.findall(r"\S {5,}\S", s)) >= 3 or re.search(r"\b[A-Z ]{6,}  *[A-Z ]{5,}\b", s):
        out.append("疑似双栏或表格")
    if re.search(r"(?i)armor\s*class|hit points|护甲等级|生命值|\bSTR\s+DEX|力量\s*敏捷", s):
        out.append("数据块")
    if re.search(r"(?i)\bd(?:4|6|8|10|12|20|100)\b|随机表|(?:\|.*){3}", s):
        out.append("表格")
    return out


def pages_of(text):
    parts = MARK.split(text)
    return dict(zip(parts[1::2], parts[2::2])) if len(parts) > 1 else {"1": text}


def source(m):
    d = m.get("documents") or []
    return d[0].get("text", "") if d else m.get("source", "")


def manifest(total, raw):
    return dict(
        total=total, raw=raw, pages={}, ranges=[], history=[], verified={}, edition="未指定"
    )


def correct(raw, c):
    before, after = c.before, c.after
    require(after.strip() and not MARK.search(after), "校正不得为空或插入页码。")
    if c.reason == "扫描转录":
        require(not raw.strip() and not before, "仅无文字原页接受扫描转录。")
        return after
    require(before and raw.count(before) == 1, "原文定位必须唯一。")
    if c.reason in ("双栏", "表格", "断行"):
        require(
            Counter(before.split()) == Counter(after.split())
            or re.sub(r"\s", "", re.sub(r"(?<=[a-zA-Z])-\n(?=[a-zA-Z])", "", before))
            == re.sub(r"\s", "", after),
            "重排必须保留原词和数字。",
        )
    else:
        require(
            max(len(before), len(after)) <= 300
            and (
                (len(before) == len(after) and sum(x != y for x, y in zip(before, after)) == 1)
                or SequenceMatcher(None, before, after).ratio() >= 0.80
            ),
            "仅允许局部逐字修复，禁止整段改写。",
        )
    require(
        not (
            len(re.findall("[a-zA-Z]", raw)) > 8
            and not re.search("[\u3400-\u9fff]", before)
            and re.search("[\u3400-\u9fff]", after)
        ),
        "不得翻译原文。",
    )
    return raw.replace(before, after, 1)


def classify(user, m, b):
    require(
        (not m.get("entries") or m.get("fidelity", {}).get("adopted"))
        and m.get("bookId")
        and len(m.get("documents", [])) == 1,
        "只在原书模组解析前校正。",
        409,
    )
    ids = {p.page for p in b.pages}
    require(len(ids) == len(b.pages), "页码重复。")
    total, raw = book(user, m["bookId"], ids)
    require(len(raw) == len(ids), "页码超出原书。")
    f = m["fidelity"]
    require(total == f["total"], "原书页数已变化，请核对版本。", 409)
    if b.ranges is not None:
        require(
            all(1 <= lo <= hi <= total for lo, hi in b.ranges)
            and sum(hi - lo + 1 for lo, hi in b.ranges) <= 500,
            "请按篇章分批，每篇最多500页。",
        )
        f["ranges"] = b.ranges
    if "edition" in b.model_fields_set:
        f["edition"] = b.edition
    for p in b.pages:
        key = str(p.page)
        s = raw[key]
        require(key not in f["raw"] or f["raw"][key].strip() == s.strip(), "原书文字已变化。", 409)
        f["raw"][key] = s
        if key in f["pages"]:
            f.setdefault("priorPages", []).append(f["pages"][key])
            f["verified"] = {}
        if p.kind in ("无关", "空白", "无法识别"):
            require(p.reason.strip(), "请记录排除或无法识别的依据。")
        if p.image or flags(s) or p.corrections or p.kind in IMAGE | {"空白", "表格", "数据块"}:
            require(p.seen_image, "请先查看第%d页原图。" % p.page)
        for c in p.corrections:
            s = correct(s, c)
        for r in p.references:
            require(
                (not r.target or r.target <= total)
                and (r.anchor in s or p.seen_image and r.note.strip()),
                "请提供有效的引用和页码。",
            )
        f["pages"][key] = {**p.model_dump(mode="json"), "text": s, "flags": flags(raw[key])}
    require(len(f["raw"]) <= 500, "单篇最多500页。")
    d = m["documents"][0]
    d["selectedPages"] = sorted(
        int(k) for k in f["raw"] if f["pages"].get(k, {}).get("kind") != "无关"
    )
    d.pop("first", None)
    d.pop("last", None)
    if f.get("adopted"):
        return
    d["text"] = "\n".join(
        f"【第{n}页】\n{f['pages'][str(n)]['text']}"
        for n in d["selectedPages"]
        if str(n) in f["pages"]
        and f["pages"][str(n)]["kind"] not in {"空白", "插画", "地图", "封面", "无法识别"}
    )
    require(len(d["text"]) <= 2_000_000, "请分章导入。")


def pending(m, art=True):
    f = m["fidelity"]
    pages = f["pages"]
    expected = set(f["raw"])
    for lo, hi in f["ranges"]:
        expected.update(str(n) for n in range(lo, hi + 1))
    if f["total"] and not f["ranges"]:
        yield "未登记篇章范围"
    for key in sorted(expected, key=int):
        p = pages.get(key)
        if not p or p["kind"] == "无法识别":
            yield f"第{key}页 · 待读页"
            continue
        if p["kind"] not in IMAGE | {"空白", "无关"} and not p["text"].strip():
            yield f"第{key}页 · 缺少正文"
        if not p["text"].strip() and p["kind"] == "混排":
            yield f"第{key}页 · 混排缺字"
        if (
            art
            and (p["kind"] in IMAGE or p["image"])
            and not any(
                a.get("originalCrop")
                and (
                    a.get("page") == int(key)
                    or (a["originalCrop"].get("spread") and a.get("page") == int(key) - 1)
                )
                and (p["kind"] != "地图" or a["kind"] == "map")
                for a in m.get("assets", [])
            )
        ):
            yield f"第{key}页 · 待收集原图"
        for r in p["references"]:
            target = pages.get(str(r["target"]))
            if (
                not target
                or target["kind"] in {"空白", "无关", "无法识别"}
                or (r["kind"] == "地图" and target["kind"] != "地图" and not target["image"])
            ):
                yield f"第{key}页 · 未解决引用 {r['anchor']}"
        for anchor in set(RISK.findall(p["text"])):
            if not any(anchor in r["anchor"] for r in p["references"]) and not p["reason"].strip():
                yield f"第{key}页 · 请核对 {anchor}"


def cited(e):
    return {
        int(p)
        for p in [
            e.get("page"),
            *(e.get("pages") or []),
            *(r.get("page") for r in e.get("sources") or []),
        ]
        if str(p).isdigit()
    }


def originals(m):
    f = m.get("fidelity", {})
    if f.get("pages") or f.get("total"):
        return {
            int(k): p["text"]
            for k, p in f["pages"].items()
            if p["kind"] not in ("无关", "空白", "无法识别")
        }
    snapshot = f.get("sourceSnapshot")
    text = snapshot[0].get("text", "") if isinstance(snapshot, list) and snapshot else snapshot
    return {int(k): v for k, v in pages_of(text or source(m) or "").items()}


def stamp(entry):
    return tasks.digest(tasks.encode({k: v for k, v in entry.items() if k != "statBlock"}))


def analyze(m):
    from ..routers import table

    entries = m.get("entries", [])
    f = m.get("fidelity", {})
    checks = []

    def issue(kind, message, e=None, level="待核对"):
        checks.append(dict(kind=kind, message=message, entry=e["id"] if e else None, level=level))

    for problem in pending(m) if f else []:
        issue("页面", problem)
    if not entries:
        return checks
    tools = table.tools_for(m["system"])
    pages = originals(m)
    ids = {e["id"] for e in entries}
    scenes = {e["id"] for e in entries if e["kind"] == "场景"}
    destinations = scenes | {e["id"] for e in entries if e["kind"] == "结局"}
    roots = [e for e in entries if e["kind"] == "场景"]
    roots.sort(key=lambda e: e.get("order") if isinstance(e.get("order"), int) else 10**9)
    seen = set()
    edges = {e["id"]: [x["to"] for x in e.get("branches") or []] for e in roots}
    queue = [roots[0]["id"]] if roots else []
    while queue:
        node = queue.pop()
        if node not in seen:
            seen.add(node)
            queue.extend(edges.get(node, []))
    inbound = set()
    outgoing = set()
    for e in entries:
        for k in ("branches", "links"):
            for edge in e.get(k) or []:
                if (
                    edge["to"] not in ids
                    or edge["to"] == e["id"]
                    or (k == "branches" and edge["to"] not in destinations)
                ):
                    issue("关联", "目标不存在、指向自身或分支未指向场景或结局", e, "错误")
                elif k == "branches":
                    inbound.add(edge["to"])
                    outgoing.add(e["id"])
        for fact in e.get("facts") or []:
            if set(fact.get("related") or []) - ids:
                issue("关联", "事实引用目标缺失", e, "错误")
    for e in entries:
        key = e["id"]
        kind = e["kind"]
        verified = f.get("verified", {}).get(key, {})
        current = verified.get("stamp") == stamp(e)
        if kind == "待核对" or not e.get("text", "").strip():
            issue("正文", "分类或正文缺失", e, "错误")
        if tools.get(kind, {}).get("gated"):
            value = e.get("disclosure") or ""
            if not value.strip():
                if not (current and verified.get("no_disclosure")):
                    issue("披露", "缺少披露条件或不适用依据", e)
            elif not table.valid_gates(value, m["system"]):
                issue("披露", "披露等级或条件格式有误", e, "错误")
            elif not (current and verified.get("verify")):
                dcs = set(re.findall(r"(?i)DC\s*(\d+)", value))
                found = set(
                    re.findall(r"(?i)DC\s*(\d+)", "\n".join(pages.get(p, "") for p in cited(e)))
                )
                if dcs - found:
                    issue("披露", "页内未找到对应 DC，请核对触发条件", e)
        if kind == "场景" and len(scenes) > 1 and not (current and verified.get("verify")):
            if key not in seen:
                issue("场景", "从首场景不可达，请核对可选入口或独立场景", e)
            elif key not in inbound or key not in outgoing:
                issue("场景", "请核对入口、出口或独立场景依据", e)
            else:
                issue("场景", "核对成功、失败和可选路径", e)
        if kind == "怪物":
            template = (m.get("templates") or {}).get(e.get("templateName"), "")
            block = e.get("numbers") or template
            if e.get("templateName") and not template:
                issue("数值", "模板未找到，请核对引用与规则版本", e)
            if (
                e.get("templateName")
                and e.get("numbers")
                and not (current and verified.get("verify"))
            ):
                issue("数值", "变体与基础模板分开保存，请核对局部覆盖", e)
            if not block and not e.get("templateName") and not e.get("statSource"):
                issue("数值", "缺少数据块或模板来源", e)
            else:
                matched = [pages[p] for p in cited(e) if p in pages]
                checked = current and verified.get("verify")
                from_catalog = (e.get("statSource") or "").startswith("图鉴 · ") and not e.get(
                    "templateName"
                )
                if not checked or (matched and e.get("numbers") and not from_catalog):
                    for reason in stat_issues(block, matched, m["system"]):
                        if not checked or reason in (
                            "同一来源数据块未匹配全部属性",
                            "伤害或生命骰式与来源不一致",
                            "六维与同一来源数据块不一致",
                        ):
                            issue("数值", reason, e)
                if not checked:
                    issue("数值", "核对完整特性、动作、豁免、变体及图鉴版本", e)
    return checks


ABILITY_NAMES = ("力量", "敏捷", "体质", "智力", "感知", "魅力")
ABILITY_KEYS = ("STR", "DEX", "CON", "INT", "WIS", "CHA")


def ability_scores(text):
    """Read labelled scores or the six cells following a standard D&D header."""
    cells = []
    for cn, en in zip(ABILITY_NAMES, ABILITY_KEYS):
        score = re.search(rf"(?:{cn}|\b{en})[：: \t]*(\d{{1,2}})(?!\d)", text, re.I)
        if not score:
            break
        cells.append(int(score[1]))
    if len(cells) == 6:
        return tuple(cells)
    heading = re.search(r"[\s|]+".join(ABILITY_KEYS), text, re.I)
    if heading:
        row = text[heading.end() :].replace("−", "-")
        pairs = re.findall(r"(\d{1,2})\s*[(（]\s*[+-]?\d+\s*[)）]", row[:220])
        if len(pairs) >= 6:
            return tuple(map(int, pairs[:6]))
    return None


def stat_issues(block, matched, system):
    from ..routers.table import stat_pairs

    values = stat_pairs(block)
    chunks = [
        c
        for s in matched
        for c in re.split(r"(?i)(?=^(?:Armor Class|护甲等级|AC\b))", s, flags=re.M)
    ]
    candidates = [c for c in chunks if values <= stat_pairs(c)]
    if values and not candidates:
        yield "同一来源数据块未匹配全部属性"
    if system == "dnd" and block:
        scores = ability_scores(block)
        expected = {ability_scores(c) for c in candidates} - {None}
        if expected and not scores:
            yield "缺少六项属性，请核对原页"
        elif expected and scores not in expected:
            yield "六维与同一来源数据块不一致"
        try:
            prep_quality.validate_dnd_block(
                SimpleNamespace(numbers=block, name=""), "\n".join(matched)
            )
        except ValueError as exc:
            yield str(exc).strip()
        if not {"AC", "HP"} <= {k for k, v in values}:
            yield "请核对护甲、生命值或局部覆盖"
        for ability, score, mod in re.findall(
            r"(力量|敏捷|体质|智力|感知|魅力|STR|DEX|CON|INT|WIS|CHA)[：:\s]*(\d+)\s*[（(]([+−-]?\d+)",
            block,
        ):
            if (int(score) - 10) // 2 != int(mod.replace("−", "-")):
                yield ability + "调整值存在疑点，保留原值"
    if matched:
        tokens = set(re.findall(r"(?i)\d+d\d+(?:[+-]\d+)?", re.sub(r"\s+", "", block)))
        if tokens and not any(
            tokens <= set(re.findall(r"(?i)\d+d\d+(?:[+-]\d+)?", re.sub(r"\s+", "", p)))
            for p in candidates or matched
        ):
            yield "伤害或生命骰式与来源不一致"


def refresh(m):
    f = m["fidelity"]
    for e in m.get("entries", []):
        if e.get("kind") == "怪物":
            e["statBlock"] = structured(
                e, m["system"], (m.get("templates") or {}).get(e.get("templateName"))
            )
    checks = analyze(m)
    names = {e["id"]: e["name"] for e in m["entries"]}
    f["issues"] = checks
    m["prepReport"] = [names.get(i["entry"], i["kind"]) + " · " + i["message"] for i in checks]
    f["state"] = (
        ("资料整理中" if checks else "等待解析")
        if not m["entries"]
        else ("存在待核对项" if checks else "验收完成")
    )
    return checks


def freeze(m, warnings):
    f = m.setdefault("fidelity", manifest(0, {}))
    f["draft"] = deepcopy(m["entries"])
    f["sourceSnapshot"] = deepcopy(m.get("documents") or m.get("source"))
    cards = [
        dict(
            kind=e["kind"],
            name=e["name"],
            text=e.get("text") or "",
            numbers=e.get("numbers") or "",
            disclosure=e.get("disclosure") or "",
            facts=[{"text": x.get("text") or ""} for x in e.get("facts") or []],
        )
        for e in m["entries"]
    ]
    checks = prep_quality.review_checks(source(m) or "", cards)
    f["parserWarnings"] = list(dict.fromkeys([*warnings, *checks["待核"]]))
    refresh(m)


def change(m, b):
    from .prep_contract import validate_entries

    f = m["fidelity"]
    entries = m["entries"]
    old = next((e for e in entries if e["id"] == b.entry), None)
    require(
        old
        and b.quote.strip()
        and (
            (b.page in originals(m) and b.quote in originals(m)[b.page])
            or (
                b.field == "bind"
                and any(
                    a.get("id") == b.target and a.get("originalCrop", {}).get("evidence") == b.quote
                    for a in m.get("assets", [])
                )
            )
        ),
        "条目不存在或引文不是对应页的连续原文。",
    )
    require(
        not cited(old) or b.page in cited(old) or b.field in ("branch", "bind"),
        "请使用条目自身的来源页。",
    )
    row = deepcopy(old)
    field = b.field
    value = b.value.strip()
    before = b.before
    verification = deepcopy(f["verified"].get(b.entry, {}))
    record = dict(
        entry=b.entry,
        field=field,
        page=b.page,
        quote=b.quote,
        reason=b.reason,
        previous=verification,
    )
    if field == "numbers":
        from ..routers.table import stat_pairs

        supported = stat_pairs(b.quote)
        replacement = stat_pairs(value)
        require(
            row["kind"] in ("人物", "怪物")
            and value
            and (
                value in b.quote
                or (
                    before
                    and len(replacement) == 1
                    and replacement <= supported
                    and len(DIGITS.findall(value)) == 1
                )
            ),
            "数值和能力必须逐字取自原文。",
        )
        original = row.get("numbers") or ""
        if before:
            require(
                original.count(before) == 1
                and "\n" not in before
                and "\n" not in value
                and len(before) <= 120
                and not DIGITS.fullmatch(before)
                and (not replacement or replacement <= supported)
                and DIGITS.search(before)
                and DIGITS.search(value)
                and DIGITS.sub("#", before) == DIGITS.sub("#", value),
                "仅可原位修正数值，不能整段覆盖。",
            )
            row["numbers"] = original.replace(before, value, 1)
        else:
            require(value not in original, "相同数据已存在。")
            row["numbers"] = (original + "\n" + value).strip()
        row["statSource"] = "模组提取"
    elif field == "typo":
        require(
            before
            and value
            and len(before) <= 8
            and len(value) <= 8
            and value in b.quote
            and row["text"].count(before) == 1
            and (
                DIGITS.findall(before) == DIGITS.findall(value)
                and SequenceMatcher(None, before, value).ratio() >= 0.65
            ),
            "仅允许唯一定位的短错字，禁止修改正文数字。",
        )
        row["text"] = row["text"].replace(before, value, 1)
    elif field == "branch":
        require(
            row["kind"] == "场景"
            and value
            and value in b.quote
            and len(value) <= 160
            and any(
                e["kind"] in ("场景", "结局") and e["id"] == b.target and b.target != b.entry
                for e in entries
            ),
            "请使用原文条件及有效目标场景。",
        )
        row["branches"] = [*(row.get("branches") or []), dict(to=b.target, label=value)]
    elif field == "disclosure":
        original = row.get("disclosure") or ""
        parts = re.fullmatch(r"\[([^\]]+)\]([^\n→]+)→([^\n→]+)", value)
        require(parts and all(x.strip() for x in parts.groups()), "需要等级、条件和内容。")
        if before:
            require(
                before in original.splitlines()
                and original.count(before) == 1
                and re.sub(r"[\s→]", "", before) == re.sub(r"[\s→]", "", value),
                "现有披露仅允许修复格式。",
            )
            row["disclosure"] = original.replace(before, value, 1)
        else:
            require(
                parts[2] in b.quote and parts[3] in b.quote and value not in original,
                "补充披露只能摘录原文的条件与内容。",
            )
            row["disclosure"] = (original + "\n" + value).strip()
    elif field == "bind":
        asset = next(
            (
                a
                for a in m.get("assets", [])
                if a["id"] == b.target and a.get("originalCrop") and a.get("page") == b.page
            ),
            None,
        )
        require(
            asset and not asset.get("entryId") and not asset.get("public"),
            "仅可绑定未关联的私有素材。",
        )
        record.update(asset=b.target)
        asset.update(entryId=b.entry, unlinked=False)
    else:
        require(field != "no_disclosure" or not row.get("disclosure"), "不能将已填条件标记为空。")
        if verification.get("stamp") != stamp(row):
            verification = {}
        f["verified"][b.entry] = {**verification, field: True, "stamp": stamp(row)}
    validate_entries(m, [row if e is old else e for e in entries], {b.entry})
    record["before"] = {k: old.get(k) for k in row if old.get(k) != row[k]}
    record["after"] = {k: row[k] for k in record["before"]}
    record["result"] = stamp(row)
    old.update(row)
    f["history"].append(record)


def restore(m):
    f = m["fidelity"]
    reverted = {x["undo"] for x in f["history"] if "undo" in x}
    idx = next(
        (
            i
            for i in reversed(range(len(f["history"])))
            if i not in reverted and "undo" not in f["history"][i]
        ),
        None,
    )
    require(idx is not None, "没有可回退的修复。")
    r = f["history"][idx]
    e = next((e for e in m["entries"] if e["id"] == r["entry"]), None)
    require(e and stamp(e) == r["result"], "条目已有后续修改。", 409)
    if r.get("asset"):
        a = next((a for a in m.get("assets", []) if a["id"] == r["asset"]), None)
        require(a and a.get("entryId") == e["id"], "素材关联已变化。", 409)
        a.pop("entryId")
        a["unlinked"] = True
    for k, v in r["before"].items():
        if v is None:
            e.pop(k, None)
        else:
            e[k] = v
    f["verified"][e["id"]] = r["previous"]
    f["history"].append(
        dict(undo=idx, entry=e["id"], field=r["field"], reason="回退", page=r["page"])
    )


def collect(db, user, m, b):
    from ..routers import table_data
    from . import prep_visual as visual

    s = visual.load(db, user.id, b.visual_id)
    require(
        s.get("book_id")
        and s["book_id"] == m.get("bookId")
        and s.get("module") == m["id"]
        and s.get("generation") == table_data.scope(user)["generation"],
        "原图与模组或资料库不一致。",
        403,
    )
    visual.verify_access(user, s)
    pages = m["fidelity"]["pages"]
    items = m.setdefault("assets", [])
    for r in b.regions:
        require(
            str(r.page) in pages and (not r.spread or str(r.page + 1) in pages), "请先登记素材页。"
        )
        if r.category == "装饰":
            continue
        info = visual.crop(db, user.id, s, r.page, r)
        if any(a.get("digest") == info["digest"] and a.get("originalCrop") for a in items):
            continue
        asset = dict(
            id="draft-original-" + info["digest"],
            digest=info["digest"],
            page=r.page,
            category=r.category,
            kind="map" if r.category == "地图" else "gallery",
        )
        matched = [e for e in m["entries"] if r.subject and e["name"] == r.subject]
        asset.update(
            title=r.title,
            public=False,
            originalCrop=dict(
                book=m["bookId"],
                source=s["digest"],
                box=r.box,
                role=r.role,
                spread=r.spread,
                rotation=r.rotation,
                evidence=r.evidence,
                method=info["method"],
            ),
            suggested=r.subject,
            unlinked=len(matched) != 1,
        )
        if len(matched) == 1:
            asset["entryId"] = matched[0]["id"]
        items.append(asset)


def inspect(m, rev, b):
    f = m["fidelity"]
    issues = refresh(m)
    result = dict(
        module=m["id"],
        revision=rev,
        state=f["state"],
        total=f["total"],
        ranges=f["ranges"],
        selected=sorted(map(int, f["raw"])),
        checked=len(f["pages"]),
        issues=issues[b.offset : b.offset + 80],
        issue_count=len(issues),
        history=len(f["history"]),
        draft_entries=len(f.get("draft", [])),
        warnings=f.get("parserWarnings", [])[b.offset : b.offset + 80],
        assets=[
            dict(
                id=a["id"],
                page=a["page"],
                kind=a["kind"],
                entry=a.get("entryId"),
                role=a["originalCrop"]["role"],
            )
            for a in m.get("assets", [])
            if a.get("originalCrop")
        ][b.offset : b.offset + 80],
    )
    if b.page:
        result.update(
            original=f["raw"].get(str(b.page), originals(m).get(b.page)),
            review=f["pages"].get(str(b.page)),
            quarantined=[x for x in f.get("quarantine", []) if x.get("page") == b.page],
            changes=[x for x in f["history"] if x.get("page") == b.page][-15:],
        )
    if not m["entries"] or list(pending(m)):
        result["next"] = (
            "review_pages" if list(pending(m, False)) else "review_assets" if issues else "parse"
        )
    else:
        result["next"] = "review_fix" if issues else "done"
    return result


def dispatch(user, b):
    from ..routers import table_data
    from .prep_direct import _read_module

    if isinstance(b, Plan):
        total, raw = book(user, b.book_id, range(b.first, b.first + b.limit))
        geometry = layout(user, b.book_id, map(int, raw))
        return dict(
            total=total,
            first=b.first,
            next=b.first + len(raw) if b.first + len(raw) <= total else None,
            pages=[
                dict(
                    page=int(n),
                    characters=len(s),
                    flags=flags(s),
                    anchors=RISK.findall(s)[:20],
                    heading=s.strip()[:100],
                    layout=geometry.get(n, "待查看原页"),
                )
                for n, s in raw.items()
            ],
        )
    with closing(table_data.connect()) as db, db:
        rev = table_data.revision(db, user.id)
        m = _read_module(db, user.id, b.module)
        if not isinstance(b, Adopt):
            require(m.get("fidelity"), "旧模组请先用 review_adopt 建立核验基线。", 409)
        if isinstance(b, Inspect):
            return inspect(m, rev, b)
        require(rev == b.revision, "请重新读取版本。", 409)
        require(
            not db.execute(
                """SELECT 1 FROM library WHERE owner=? AND kind='sessions'
            AND json_extract(body,'$.moduleId')=? AND json_extract(body,'$.hostPending') IS NOT NULL""",
                (user.id, b.module),
            ).fetchone(),
            "请先处理待定主持行动。",
            409,
        )
        if isinstance(b, Adopt):
            require(
                m.get("entries") and not m.get("fidelity") and not m.get("prepEdition"),
                "仅可为已有条目的旧模组登记一次。",
                409,
            )
            docs = m.get("documents") or []
            require(len(docs) <= 1 and source(m).strip(), "需要唯一来源的原文。")
            f = m["fidelity"] = manifest(0, {})
            if docs and not docs[0].get("local") and (docs[0].get("bookId") or m.get("bookId")):
                doc = docs[0]
                nums = doc.get("selectedPages") or list(map(int, pages_of(doc["text"])))
                require(0 < len(nums) <= 500, "请先核对旧模组页码。")
                m["bookId"] = doc.get("bookId") or m["bookId"]
                count, raw = book(user, m["bookId"], nums)
                require(len(raw) == len(set(nums)), "旧模组页码超出原书。")
                f["total"], f["raw"] = count, raw
            f["adopted"] = True
            freeze(m, m.get("prepReport") or [])
        elif isinstance(b, Pages):
            classify(user, m, b)
        elif isinstance(b, Art):
            collect(db, user, m, b)
        elif isinstance(b, Fix):
            change(m, b)
        elif isinstance(b, Restore):
            restore(m)
        else:
            raise HTTPException(422, "未知操作。")
        refresh(m)
    result = table_data.persist(
        table_data.Change(kind="modules", id=b.module, revision=rev, value=m), user, reviewed=True
    )
    return inspect(m, result["revision"], Inspect(module=b.module))


def layout(user, book_id, pages):
    """Inspect embedded images/column geometry in the existing isolated PDF worker."""
    import subprocess
    import sys
    from pathlib import Path
    from ..config import SessionLocal
    from ..routers.books.export import _exportable

    with SessionLocal() as session:
        path = Path(_exportable(session, book_id, user).filepath)
    try:
        proc = subprocess.run(
            [
                sys.executable,
                "-I",
                str(Path(__file__).parents[1] / "visual_pdf.py"),
                str(path),
                "--survey",
                json.dumps(list(pages)),
            ],
            capture_output=True,
            check=True,
            stdin=subprocess.DEVNULL,
            timeout=22,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return json.loads(proc.stdout)
    except (OSError, subprocess.SubprocessError, ValueError):
        return {}


def structured(e, system, template=None):
    """A lossless ordered index. Preserve distinct named actions and variant overrides."""
    import unicodedata

    sections = []
    name = "基本信息"
    text = e.get("numbers") or template or ""
    for part in re.split(r"(?=【[^】\n]{1,60}】)|\n", text):
        if not part.strip():
            continue
        head = re.match(r"【([^】]+)】", part)
        if head:
            name = head[1]
            part = part[head.end() :]
        if not sections or name != sections[-1]["section"]:
            sections.append(dict(section=name, fields=[]))
        if not part.strip():
            continue
        keys = (
            "Armor Class|Hit Points|Speed|Challenge|Senses|Skills|Languages|AC|HP|CR|力量|敏捷|体质|智力|感知|魅力|生命值|护甲等级|速度|挑战等级"
            if system == "dnd"
            else "STR|CON|SIZ|DEX|APP|INT|POW|EDU|HP|MP|SAN|MOV|DB|体格|护甲"
        )
        for line in re.split(
            r"(?:[，,。]\s*|(?<=\d)\s*|(?<=[)）])\s+)(?=(?:" + keys + r")\s*[:：\d])", part
        ):
            match = re.match(
                r"^(" + keys + r"|[^：:\n]{1,40}(?=\s*[:：]))(?:\s*[:：]\s*|\s+|(?=\d))(.+)$",
                line,
                re.I,
            )
            field, value = match.groups() if match else ("", line)
            sections[-1]["fields"].append(
                dict(
                    label=field,
                    value=value,
                    raw=line,
                    dice=re.findall(
                        r"\d*[dD]\d+(?:\s*[+-]\s*\d+)?", unicodedata.normalize("NFKC", value)
                    ),
                )
            )
    return dict(
        system=system, source=e.get("statSource"), template=e.get("templateName"), sections=sections
    )


def preserve(db, user, document):
    """Normal UI saves cannot replace the original evidence, snapshot or audit trail."""
    from .prep_direct import _read_module

    try:
        old = _read_module(db, user.id, document["id"])
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        old = {}
    if old.get("fidelity"):
        document["fidelity"] = old["fidelity"]
        f = document["fidelity"]
        if f["total"]:
            for key in ("documents", "bookId", "source"):
                if key in old:
                    document[key] = old[key]
                else:
                    document.pop(key, None)
        if document.get("entries") and not f.get("draft"):
            require(not list(pending(document, False)), "请先完成读页核对。", 409)
            freeze(document, document.get("prepReport") or [])
        else:
            refresh(document)
    elif document.get("fidelity") and document.get("entries"):
        document["fidelity"] = manifest(0, {})
        freeze(document, document.get("prepReport") or [])
