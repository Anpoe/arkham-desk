"""Rebuild the public result from the saved dice and the original KP request."""
from fastapi import HTTPException

from .keeper import grade, integer, label


RULES = {"coc": "CoC 7", "dnd": "D&D 5e"}
ABILITIES = ("力量", "敏捷", "体质", "智力", "感知", "魅力")


def request(system, stats, skill, difficulty, edge=0, mode="属性检定", proficient=False):
    limit = 2 if system == "coc" else 1
    if not label(skill, 64) or not integer(edge, -limit, limit):
        return None
    extra = {"edge": edge} if edge else {}
    value = stats.get(skill)
    if system == "coc":
        if not integer(value, 0, 999) or type(difficulty) is not int or difficulty not in (1, 2, 5):
            return None
        return dict(skill=skill, target=value, difficulty=difficulty, **extra)
    if skill not in ABILITIES or not integer(difficulty, 1, 40):
        return None
    mod = stats.get(skill + "调整值")
    if mod is None and integer(value, 1, 30):
        mod = (value - 10) // 2
    if mode not in ("属性检定", "攻击", "豁免") or type(proficient) is not bool:
        return None
    if mode == "豁免" and skill + "豁免" in stats:
        mod = stats[skill + "豁免"]
    elif proficient:
        bonus = stats.get("熟练加值")
        if not integer(bonus, 1, 12) or not integer(mod, -10, 20):
            return None
        mod += bonus
    if mode != "属性检定":
        extra["mode"] = mode
    if proficient:
        extra["proficient"] = True
    if not integer(mod, -10, 32):
        return None
    return dict(skill=skill, target=difficulty, difficulty=1, modifier=mod, **extra)


def bind(check, event, actor, system):
    data = dict(check, requestId=event, actorId=actor["id"], rules=RULES[system])
    if (actor.get("link") or {}).get("id"):
        data["sheetId"] = actor["link"]["id"]
    return data


def evaluate(system, actor, original, turn, *, generated=False):
    bad = HTTPException(409, "检定来源、角色或骰点不匹配。请核对记录，放弃无效检定后重新行动。")
    dice = turn.get("hostDice")
    if (not original or original != turn.get("hostCheck") or turn.get("speaker") != "掷骰"
            or not isinstance(dice, list)):
        raise bad
    skill, target, level = original["skill"], original["target"], original["difficulty"]
    edge = original.get("edge", 0)
    mode = original.get("mode", "属性检定")
    fresh = request(system, actor["stats"], skill, target if system == "dnd" else level, edge,
                    mode, original.get("proficient", False))
    if not fresh or bind(fresh, original["requestId"], actor, system) != original:
        raise bad
    if system == "coc":
        if (len(dice) != 2 + abs(edge) or any(not integer(x, 0, 90) or x % 10 for x in dice[:-1])
                or not integer(dice[-1], 0, 9)):
            raise bad
        options = [tens + dice[-1] or 100 for tens in dice[:-1]]
        total = max(options) if edge < 0 else min(options)
        extra = ""
        if edge:
            extra = ("奖励" if edge > 0 else "惩罚") + str(abs(edge)) + " · " + " / ".join(map(str, options)) + " → "
        outcome = grade(total, target)
        if outcome == "成功":
            outcome = "普通成功"
        limit = target // level
        passed = total == 1 or ("成功" in outcome and total <= limit)
        if not passed and "成功" in outcome:
            outcome += "（未通过）"
        kind = {1: "普通", 2: "困难", 5: "极难"}[level]
        text = f"{skill} · {kind}检定（技能 {target}） · D100 {extra}{total} / 目标 {limit} · {outcome}"
    else:
        if len(dice) != 1 + abs(edge) or any(not integer(x, 1, 20) for x in dice):
            raise bad
        natural = min(dice) if edge < 0 else max(dice)
        extra = ""
        if edge:
            extra = ("优势" if edge > 0 else "劣势") + " " + " / ".join(map(str, dice)) + " → "
        mod = fresh["modifier"]
        bonus = f" + {mod}" if mod > 0 else f" − {-mod}" if mod < 0 else ""
        total = natural + mod
        passed = total >= target
        outcome = "成功" if passed else "失败"
        goal = "DC"
        if mode == "攻击":
            goal = "AC"
            passed = natural == 20 or (natural != 1 and passed)
            outcome = "重击" if natural == 20 else "自动未命中" if natural == 1 else "命中" if passed else "未命中"
        text = f"{skill} · {mode} · D20 {extra}{natural}{bonus} = {total} / {goal} {target} · {outcome}"
    if generated:
        return dict(original, dice=dice, total=total, outcome=outcome, passed=passed, text=text)
    if text != turn.get("text"):
        raise bad
    return dict(original, dice=dice, total=total, outcome=outcome, passed=passed)
