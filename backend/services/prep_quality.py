"""Source-aware checks shared by the two preparation executors. No model calls."""
import re
from collections import Counter

from . import random_tables

WRITING = """使用自然、完整的中文。叙事保留动作、人物语气、情绪变化、感官细节和作者的演出提示。
原有台词、谜面、朗读框忠实翻译，单列玩家可见内容，不增写台词。主持秘密和答案分开。
按玩家行动顺序写清前提、检定与成功或失败后果，区分自动发生与可选检定。不要把整个场景塞进物品的效果与条件。
同一信息只写一次，用关联复用。速查可短，不能省略行为主体、目标、时间、例外或触发条件。"""

ARCHIVE = """cards 是完整的主持资料。chapter 只保存可执行要点，不能用它的摘要替代 cards。引用均按下述 ID 规则。
人物、怪物有数据块时必须填 numbers，不把整个数据块塞入正文。外部图鉴引用在正文保留原名，勿捏造同篇模板。
随机表仅在 cards 建独立卡，手册自动复用。写明使用条件。按点数顺序在 sources 为每行附含点数及结果的逐字原文 quote，翻译放表格内。
不把外部表引用当作本地表。不为普通口述创建展示方案，不将纯地点列表、剧情中的藏宝图当成地图。"""

REVIEW = """逐项核对本页原文和整个卡片索引。补回遗漏的对象、可朗读内容、人物反应、检定、失败代价、
证词来源、知情边界、时间变化、分支、奖励、表格每行、骰式及附录数据。特别检查缺少披露的条目。
校正分类和小节、独立 numbers、角色身份及模板。保留所有独有事实。按场景补齐可证实的地点、人物、互动、事件和结局分支。
核对 coverage 中的候选与计划。发现遗漏须交 corrected，无法核实写 blockers。仅核对卡号不算完成。"""

BLOCK = re.compile(r"(?:护甲等级|Armor\s+Class|\bAC)[\s—_]*[:：]?\s*\d+.{0,160}?(?:生命值|Hit\s+Points|\bHP)\s*[:：]?\s*\d+", re.I | re.S)
DIE = re.compile(r"(?<![a-z0-9])(\d*)d(\d+)(?:\s*([+＋-])\s*(\d+))?", re.I)
EMPTY = re.compile(r"(?im)^\s*(?:【[^】]+】\s*)?(?:undefined|null|\[object Object\])\s*$")
TABLE = re.compile(r"(?im)^\s*\|\s*\d*[dD]\d+\s*\|")
HEADER = re.compile(r"(?im)^[ \t|]*(?:1)?d(\d{1,4})(?:[ \t|]+[^\n]*)?\r?\n")
SPAN = re.compile(r"^\s*\|?\s*0*(\d+)(?:\s*[-–—~～至]\s*0*(\d+))?(?=[\s|.、:：)]|$)")


def guide(system):
    from ..routers import table
    # Reuse the traditional extraction rules without the page-only output schema.
    rules = table.extraction_prompt(system).removesuffix(table.BASELINE_OUTPUT)
    rules = rules.replace("to逐字复制目标name", "to填目标ID").replace("交由系统自动补全", "保留原书引用")
    return "\n".join((rules, table.review_guide(system).replace("关联卡全名","关联卡ID"), WRITING, ARCHIVE))


def dice_in(text):
    return {(int(n or 1), int(s), int((op.replace("＋", "+") or "+") + (mod or "0")))
            for n, s, op, mod in DIE.findall(text)}


def table_check(card, source):
    die, rows = random_tables.parse(card.text)
    if not dice_in(die) <= dice_in(source):
        raise ValueError("随机表骰式与原文不符")
    evidence = [s.quote for s in card.sources if s.quote]
    cursor = 0
    for i, (lo, hi, cells) in enumerate(rows):
        quote = evidence[i] if i < len(evidence) else ""
        if not evidence:
            # Native tables need no translation evidence when each raw row matches.
            raw = source[cursor:]
            compact = re.sub(r"\s+", "", source)
            quote = next((line for line in raw.splitlines() if SPAN.match(line)
                          and all(cell in line for cell in cells[1:])), "")
            if not quote and all(re.sub(r"\s+", "", cell) in compact for cell in cells[1:]):
                # PDF text can put each die face on a line above its result.
                pair = re.search(r"(?m)^[ \t]*" + re.escape(cells[0]) + r"[ \t]*\r?\n[ \t]*"
                                 + re.escape(cells[1]) + r"(?=[ \t\r\n]|$)", raw)
                if pair:
                    quote = pair[0]
        match = SPAN.match(quote)
        at = source.find(quote, cursor)
        if (not match or at < 0 or int(match[1]) != lo or int(match[2] or match[1]) != hi
                or not quote[match.end():].strip(" \t\n|.、:：)")
                or dice_in(" ".join(cells[1:])) != dice_in(quote[match.end():])):
            raise ValueError(f"随机表第 {i+1} 行需按顺序在 sources 提供含点数、结果与原骰式的原文")
        cursor = at + len(quote)


def card_check(card, source):
    if any(EMPTY.search(x) for x in (card.text, card.numbers, card.disclosure,
                                    card.identity, card.goal, card.appearance, *(f.text for f in card.facts))):
        raise ValueError(f"{card.name} 含未填写的占位值")
    if card.kind == "宝藏与物品" and review_checks("", [card.model_dump()])["待核"]:
        raise ValueError(f"{card.name} 请分栏整理发现条件、检定以及物品用途，谜题单独建场景")
    if card.kind == "随机表":
        table_check(card, source)
    elif TABLE.search(card.text):
        raise ValueError(f"{card.name} 的骰表须独立归入随机表")
    if card.kind in ("怪物","人物","规则") and (
            BLOCK.search(card.text) or any(BLOCK.search(f.text) for f in card.facts)):
        raise ValueError(f"{card.name} 请将完整战斗数据块移入人物或怪物的 numbers")


def triggers(source):
    """Candidates, never facts. Limit context to one original sentence per occurrence."""
    pattern = r"第[一二三四五六七八九十\d]+次使用|至少[一二三四五\d]+[个次条件名].{0,16}?后|(?:\d+\s*小时|次日|翌日).{0,25}?(?:返回|交付|到期|截止)|after (?:the )?(?:first|second|third) use|within \d+ hours"
    hits = []
    for sentence in re.split(r"(?<=[。！？!?])|\n\s*\n", source):
        match = re.search(pattern, sentence, re.I | re.S)
        if match:
            hits.append(sentence[max(0,match.start()-60):match.end()+65].strip())
    return list(dict.fromkeys(hits))[:12]


def coverage(source):
    hints = {}
    if candidates := triggers(source):
        hints["跨场景触发候选"] = candidates
    blocks = len(BLOCK.findall(source))
    if blocks:
        hints["战斗数据块"] = blocks
    for match in HEADER.finditer(source):
        sides = int(match[1])
        spans = [SPAN.match(x) for x in source[match.end():].splitlines()[:min(500, sides * 10)]]
        cursor = 1
        for span in spans:
            if span and int(span[1]) == cursor:
                cursor = int(span[2] or span[1]) + 1
                if cursor == sides + 1 and sides >= 2:
                    hints.setdefault("随机表", []).append("D" + str(sides))
                    break
    checks = list(dict.fromkeys(re.findall(r"(?i)(?<![a-z])DC\s*\d+", source)))
    if checks:
        hints["检定"] = checks[:40]
    return hints


def missing(source, cards):
    hints = coverage(source)
    errors = []
    def blocks(text):
        return Counter(tuple(re.findall(r"\d+", m.group())[:1] + re.findall(r"\d+", m.group())[-1:])
                       for m in BLOCK.finditer(text))
    found = Counter()
    for c in cards:
        if c.kind in ("人物", "怪物"):
            found.update(blocks(c.numbers))
    if blocks(source) - found and (any(c.kind in ("怪物","人物") for c in cards)
                                  or re.search(r"(?i)STR\s+DEX|挑战等级|\bChallenge\b|【动作】",source)):
        errors.append("原文战斗数据块未全部填入 numbers")
    expected = Counter(hints.get("随机表", []))
    for c in cards:
        if c.kind == "随机表":
            die, _ = random_tables.parse(c.text)
            if die.upper().startswith(("1D", "D")):
                expected[die.upper().removeprefix("1")] -= 1
    if +expected:
        errors.append("原文骰表未独立收录 " + "、".join(+expected))
    return errors


def protect_values(old, new):
    def tokens(s):
        return Counter(re.findall(r"(?i)[+-]?\d*[dD]\d+(?:[+-]\d+)?|[+-]?\d+|N/A", s))
    from ..routers.table import stat_pairs
    if old and (tokens(old) - tokens(new) or stat_pairs(old) - stat_pairs(new)):
        raise ValueError("复核不能丢失原有战斗数值或改变属性对应关系")


def connected(plan):
    if not plan or plan.notes or not plan.links or any(d.uncertain for d in plan.links):
        return False
    seen = {plan.start}
    while True:
        size = len(seen)
        for d in plan.links:
            if d.a in seen:
                seen.add(d.b)
            if d.b in seen and not d.oneWay:
                seen.add(d.a)
        if size == len(seen):
            return all(r.id in seen for r in plan.rooms)


def requires_gate(card, text):
    return bool(re.search(r"(?i)DC\s*\d+", text) and
                re.search(r"(?i)(?:察觉|调查|洞悉|发现|看见|得知).{0,20}DC\s*\d+|DC\s*\d+.{0,20}(?:发现|看见|得知)", card.text))


def warnings(rows):
    """Advisory only. Do not create unsupported relationships just to silence a check."""
    from . import prep_core
    result = prep_core.analysis(rows)
    locations = {r["id"] for r in rows if r["kind"] == "地点"}
    endings = {r["id"] for r in rows if r["kind"] == "结局"}
    routed = set()
    for row in rows:
        if row["kind"] != "场景":
            continue
        if locations and not any(e["to"] in locations for e in row.get("links", [])):
            result.append(row["name"] + " · 核对所属地点")
        if not row.get("disclosure"):
            result.append(row["name"] + " · 核对可见信息与检定条件")
        routed.update(e["to"] for e in row.get("branches", []))
    if len(endings) > 1 and endings - routed:
        result.append("核对场景通向各结局的条件和分支")
    return result


def catalog(rows, notices):
    """Keep one private snapshot for the compiled manual and the human copy."""
    from ..config import SessionLocal
    from ..routers import table
    from sqlalchemy.exc import SQLAlchemyError

    targets = []
    local = {r["name"] for r in rows if r["kind"]=="怪物" and r.get("numbers")}
    for row in rows:
        kind = row["kind"]
        if kind in ("怪物","人物"):
            if kind == "人物" and not row.get("templateName"):
                continue
            if row.get("numbers") or row.get("templateName") in local or BLOCK.search(row["text"]):
                continue
        elif kind not in ("宝藏与物品", "规则"):
            continue
        if "【图鉴参考" not in row["text"]:
            targets.append(dict(id=row["id"], name=row.get("templateName") or row["name"], kind="怪物" if kind=="人物" else kind))
    hits = {}
    try:
        with SessionLocal() as db:
            for start in range(0, len(targets), 300):
                request = table.DndLookupRequest(items=targets[start:start + 300])
                hits.update(table.dnd_lookup(request, db)["matches"])
    except SQLAlchemyError:
        notices.append("本地图鉴暂不可用，保留原书资料")
    return hits


def enrich(rows, hits):
    for row in rows:
        match = hits.get(row["id"])
        if not match:
            continue
        origin = "图鉴 · " + match["source"] + " · " + match["name"]
        if row["kind"] in ("怪物","人物"):
            if row.get("numbers"):
                continue
            row.update(numbers=match["text"], statSource=origin)
        elif "【图鉴参考" not in row["text"]:
            row["text"] += "\n【图鉴参考 · " + origin + "】\n" + match["text"]
        row["tags"] = list(dict.fromkeys([*row.get("tags", []), *match["tags"]]))


def account(reading, archive):
    points = {h["label"]:h["quote"] for h in reading.get("highlights", [])}
    if archive.unresolved.keys() - points.keys():
        raise ValueError("未归档项必须对应通读要点")
    found = {}
    for label, quote in points.items():
        matches = [c.id for c in archive.cards if any(
            quote in item.quote for item in (c, *c.sources, *c.facts)
        )]
        if matches:
            found[label] = matches
        elif label not in archive.unresolved:
            raise ValueError(f"要点「{label}」缺少承载条目，在对应 sources 保留原文短引或说明原因")
    return found


def review_checks(source, cards):
    def dc(text):
        return Counter(re.findall(r"(?i)DC\s*(\d{1,3})(?!\d)", text))
    expected = dc(source)
    actual = Counter()
    checks = []
    for c in cards:
        actual.update(dc("\n".join([c["text"], c.get("disclosure",""), c.get("numbers",""),
                                     *(f["text"] for f in c.get("facts",[]))])))
        if c["kind"] == "宝藏与物品" and c["text"].count("【") <= 1 and sum(dc(c["text"]).values()) >= 2:
            checks.append(c["name"] + " · 拆分发现条件、可见提示、解法与奖励")
    if expected - actual:
        checks.append("核对检定次数与条件 · " + "、".join(f"DC {k} × {n}" for k,n in (expected - actual).items()))
    return {"待核": checks}


def validate_dnd_block(card, original):
    if not BLOCK.search(card.numbers):
        return
    # Match the reader and editor in RecordText.tsx / monsterStats.ts.
    vitals = {m[1]:m[2] for m in re.finditer(
        r"(?m)^(护甲等级|生命值)[ \t]*[：:][ \t]*(\d+)", card.numbers)}
    if len(vitals) != 2:
        raise ValueError(f"{card.name} 护甲等级、生命值须分行写成「护甲等级：数值」「生命值：数值」")
    for part in re.split(r"(?i)(?=(?:Armor\s+Class|护甲等级|\bAC\b)[\s—_:：]*\d)",original):
        block = BLOCK.search(part)
        if not block:
            continue
        nums = re.findall(r"\d+", block.group())
        if [nums[0], nums[-1]] != [vitals["护甲等级"], vitals["生命值"]]:
            continue
        missing = []
        if re.search(r"(?im)^[ \t]*(?:Speed\b|速度)",part) and not re.search(r"(?m)^速度[：:]\s*\S",card.numbers):
            missing.append("速度")
        if re.search(r"(?im)^[ \t]*(?:ACTIONS|动作)[ \t]*$",part) and not re.search(
                r"(?m)^【动作】\s*\S",card.numbers):
            missing.append("【动作】")
        if re.search(r"(?i)STR\s+DEX\s+CON", part) and re.search(r"(?i)WIS\s+CHA",part):
            if not any(all(re.search(k+r"\s*[：:]?\s*\d+",line)
                           for k in ("力量","敏捷","体质","智力","感知","魅力"))
                       for line in card.numbers.splitlines()):
                missing.append("同一行的六项完整属性名及数值")
        if missing:
            raise ValueError(f"{card.name} 请核对数据块，缺少" + "、".join(missing))
        break
