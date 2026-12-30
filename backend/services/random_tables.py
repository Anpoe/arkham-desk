"""Private roll tables shared by preparation, live play and AI hosts."""
import re
import secrets

DIE = re.compile(r"([0-9]{0,2})[dD]([0-9]{1,4})")
EXTRA = re.compile(r"(?<![0-9A-Za-z])([0-9]*[dD][0-9]+)(?:\s*([+＋-])\s*([0-9]{1,6}))?(?![0-9A-Za-z])")
SPAN = re.compile(r"([0-9]{1,5})(?:\s*[-–—~～至]\s*([0-9]{1,5}))?")


def dice(label):
    match = DIE.fullmatch(label)
    if match:
        count, sides = int(match[1] or 1), int(match[2])
        if 1 <= count <= 50 and 2 <= sides <= 1000:
            return count, sides
    raise ValueError("骰式无效，请使用 D100、2D6 等格式（最多 50D1000）")


def parse(text):
    if len(text) > 64000:
        raise ValueError("表格过长，请拆分后再试")
    lines = [line.strip() for line in text.splitlines() if line.strip().startswith("|")]
    if not lines or any(not line.endswith("|") for line in lines):
        raise ValueError("请使用带骰式表头的竖线表格")
    cells = [[s.strip() for s in line[1:-1].split("|")] for line in lines]
    label = cells[0][0]
    low, sides = dice(label)
    high = low * sides
    rows = []
    for row in cells[1:]:
        if all(re.fullmatch(r":?-{2,}:?", s) for s in row):
            continue
        match = SPAN.fullmatch(row[0])
        if not match or len(row) not in (2, 3) or not row[1]:
            raise ValueError(f"请核对点数和结果 · {row[0][:40] or '空行'}")
        start = int(match[1])
        end = int(match[2] or match[1])
        if not low <= start <= end <= high:
            raise ValueError(f"点数超出范围 · {row[0]}")
        rows.append((start, end, row))
    cursor = low
    for start, end, row in sorted(rows):
        if start < cursor:
            raise ValueError(f"点数重叠 · {start}–{min(cursor-1,end)}")
        if start > cursor:
            raise ValueError(f"缺少点数 · {cursor}–{start-1}")
        cursor = end + 1
    if cursor <= high:
        raise ValueError(f"缺少点数 · {cursor}–{high}")
    return label, rows


def draw(text):
    label, rows = parse(text)
    rolls = []

    def roll(formula):
        count, sides = dice(formula)
        if len(rolls) >= 17:
            raise ValueError("附加骰过多，请人工裁定")
        values = [secrets.randbelow(sides) + 1 for _ in range(count)]
        total = sum(values)
        rolls.append(dict(formula=formula, values=values, total=total))
        return total

    number = roll(label)
    row = next(row for start, end, row in rows if start <= number <= end)
    if re.search(r"转掷|转抽|再抽.*表|重掷", row[1]):
        return dict(rolls=rolls, span=row[0], result=row[1], note="需主持手动处理 · " + (row[2] if len(row)>2 else ""))
    def extra(match):
        value = roll(match[1])
        if match[2]:
            delta = int(match[3]) * (-1 if match[2] == "-" else 1)
            rolls[-1].update(modifier=delta, total=value + delta)
            value += delta
        return str(value)

    result = EXTRA.sub(extra, row[1])
    return dict(rolls=rolls, span=row[0], result=result, note=row[2] if len(row)>2 else "")


def host_draw(entries, private, index, turn):
    row = next((r for r in entries if r["index"] == index and r.get("kind") == "随机表"), None)
    if type(index) is not int or not row:
        return {"error": "请选择当前模组中的随机表编号"}
    try:
        record = dict(index=index, name=row["name"], turn=turn, **draw(row["text"]))
    except ValueError as exc:
        return {"error": str(exc)}
    private["tableDraws"] = [*private.get("tableDraws", []), record][-30:]
    return record
