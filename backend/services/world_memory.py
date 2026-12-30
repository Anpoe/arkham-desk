"""Append-only assertions in one branch. A subject's slots change independently."""

import json
import unicodedata

from .keeper import label, error

KINDS = ("人物", "地点", "物品", "组织", "事件")
VIEWS = ("事实", "传闻", "已知", "判断", "秘密", "谎言", "经历", "关系", "披露条件")
GUIDE = """
每轮先核对 memories，重访时用 recall_world 查相关对象和历史。即兴命名的店铺、人物也登记。
record_world 逐项保存本轮确实发生的状态变化，用同一对象名和属性替换旧值，保留独立属性。
事实/传闻的 subject 为对象，个人记录的 subject 必须是知情者本人。写明亲历、转述、推测来源；
传话时填 sender 并给接收人单独记录，未传递不得共享。判断中只写本人相信的内容，不标注幕后真相。
经历用不同属性区分重要承诺、恩怨和交易。关系属性填对方姓名。秘密、谎言、披露条件分开。
扮演前用 npc_view 只依据该视角、原始人物资料与现场观察说话。仅玩家已经获知的内容可 public。
记录不代替实际物品、战斗结算。冲突先核实，确有依据再填写 correction 解释。
"""


def specs(tool):
    word = {"type": "string"}
    return (
        tool(
            "record_world",
            "记录事实或个人记忆。slot 为稳定属性，basis 为来源，sender、correction 无则空。",
            kind=dict(word, enum=list(KINDS)),
            subject=word,
            view=dict(word, enum=list(VIEWS)),
            slot=word,
            value=word,
            basis=word,
            sender=word,
            public={"type": "boolean"},
            correction=word,
        ),
        tool("recall_world", "按对象名或关键词查当前值和历史，空串查最近变化。", keyword=word),
        tool("npc_view", "只取该人物自己的认知、关系和经历。", subject=word),
    )


def normalized(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def identity(kind, subject, view, slot):
    return kind, normalized(subject), view, normalized(slot)


def row_key(row):
    return identity(row["kind"], row["subject"], row["view"], row["slot"])


def current(rows):
    latest = {}
    for row in rows:
        key = row_key(row)
        latest.pop(key, None)
        latest[key] = row
    return list(latest.values())


def recall(private, keyword="", person=False):
    if keyword != "" and not label(keyword, 160) or person and not keyword:
        return error("请核对人物或关键词。")
    rows = private.get("memories", [])
    if person:
        return {
            "perspective": [
                {k: r[k] for k in ("view", "slot", "value", "basis", "sender", "at")}
                for r in current(rows)
                if normalized(r["subject"]) == normalized(keyword) and r["view"] in VIEWS[2:]
            ]
        }

    def matches(r):
        detail = r.get("oracle", {})
        fields = [r[k] for k in ("subject", "value", "slot", "sender")]
        fields.extend(detail.get(k, "") for k in ("ref", "question", "scene"))
        return normalized(keyword) in normalized(" ".join(fields))

    history = [r for r in rows if matches(r)]
    keys = {row_key(r) for r in history}
    return dict(
        current=[r for r in current(rows) if row_key(r) in keys][-40:], history=history[-24:]
    )


def relevant(private, text):
    rows = current(private.get("memories", []))
    target = normalized(text)
    selected = []
    remaining = 8000
    for row in reversed(rows):
        scene = row.get("oracle", {}).get("scene")
        if not (
            normalized(row["subject"]) in target
            or normalized(row["slot"]) in target
            or scene
            and scene in text
        ):
            continue
        size = len(json.dumps(row, ensure_ascii=False)) + 2
        if size > remaining:
            break
        selected.append(row)
        remaining -= size
        if len(selected) == 32:
            break
    return selected[::-1]


def read(world, kind, subject, view, slot):
    """Single lookup for conditions, consistency checks and runtime actions."""
    key = identity(kind, subject, view, slot)
    return next((r for r in reversed(world.private.get("memories", [])) if row_key(r) == key), None)


def value(world, kind, subject, view, slot):
    row = read(world, kind, subject, view, slot)
    if row:
        return row["value"]
    if view == "事实":
        if (kind, subject, slot) == ("人物", "调查员", "位置"):
            return world.reply.get("scene", world.scene) or None
        if (
            kind == "事件"
            and slot == "线索"
            and any(
                c.get("name") == subject and not c.get("secret")
                for c in world.state.get("known", [])
            )
        ):
            return "已获得"
        if kind == "物品" and slot == "数量" and world.state.get("actors"):
            return str(
                sum(a.get("items", []).count(subject) for a in world.state["actors"])
                + world.state.get("loot", []).count(subject)
            )
    return None


def value_of_life(world, subject):
    return value(world, "人物", subject, "事实", "生死")


def movement(world, subject, place, correction=""):
    if value_of_life(world, subject) in ("死亡", "已死亡") and not correction:
        return error("人物已死亡，请核对时间、移动者或补充剧情依据。")
    people = [
        (k, v)
        for k, v in world.private.get("npcs", {}).items()
        if normalized(v.get("name") or k) == normalized(subject)
    ]
    if len(people) > 1:
        return error("存在同名人物，请核对身份。")
    if people:
        ref, npc = people[0]
        if not correction and (
            not npc.get("hp")
            or ref in world.private.get("combat", {}).get("order", [])
            or world.private.get("injuries", {}).get(ref, {}).get("down")
        ):
            return error("人物受伤或正在战斗，请核对行程。")
        if not correction and npc.get("movedAt") == world.now and npc.get("location") != place:
            return error("同一时刻出现冲突行程，请核对位置。")
        npc.update(location=place, movedAt=world.now)
    return {}


def observe(world):
    """Mirror validated action outcomes, never infer facts from player proposals."""
    reply = world.reply
    if label(reply.get("scene"), 80):
        record(world, "人物", "调查员", "事实", "位置", reply["scene"], "场景切换", public=True)
    for clue in reply.get("clues", []):
        if label(clue.get("name"), 80):
            record(world, "事件", clue["name"], "事实", "线索", "已获得", "调查发现", public=True)
    bags = {"pool": world.state.get("loot", [])}
    names = {"pool": "公共战利品"}
    for i, actor in enumerate(world.state.get("actors", [])):
        ref = f"ally{i}" if i else "pc"
        bags[ref] = actor.get("items", [])
        names[ref] = actor.get("name") or ref
    for item in {r["item"] for r in reply.get("inventory", []) + reply.get("transfers", [])}:
        counts = {k: v.count(item) for k, v in bags.items()}
        for op in reply.get("inventory", []):
            if op["item"] == item and "pc" in counts:
                counts["pc"] += (1 if op["action"] == "add" else -1) * op.get("amount", 1)
        for op in reply.get("transfers", []):
            if op["item"] == item:
                if op["source"] in counts:
                    counts[op["source"]] -= op["amount"]
                counts[op["destination"]] += op["amount"]
        record(
            world,
            "物品",
            item,
            "事实",
            "数量",
            str(sum(counts.values())),
            "队伍背包结算",
            public=True,
        )
        owners = "、".join(names[k] for k, n in counts.items() if n > 0) or "队伍未持有"
        if value(world, "物品", item, "事实", "持有人") != owners:
            record(
                world,
                "物品",
                item,
                "事实",
                "持有人",
                owners,
                "队伍背包结算",
                public=True,
                correction="实际物品流转",
            )


def projection(private, manual):
    # Keep the last *disclosed* value even when a private update supersedes it.
    rows = private.get("memories", [])
    if not manual:
        rows = [dict(r, basis="已公开", sender="", correction="") for r in rows if r["public"]]
    active = {id(r) for r in current(rows)}
    names = {}
    result = []
    for r in rows:
        name = names.setdefault((r["kind"], normalized(r["subject"])), r["subject"])
        result.append(
            dict(
                {k: v for k, v in r.items() if k != "oracle"}, subject=name, active=id(r) in active
            )
        )
    return result


def record(world, kind, subject, view, slot, value, basis, sender="", public=False, correction=""):
    if (
        kind not in KINDS
        or view not in VIEWS
        or view in VIEWS[2:]
        and kind != "人物"
        or not all(label(v, n) for v, n in [(subject, 80), (slot, 80), (value, 360), (basis, 240)])
        or sender != ""
        and (not label(sender, 80) or sender == subject or view not in VIEWS[2:])
        or correction != ""
        and not label(correction, 240)
        or not isinstance(public, bool)
        or public
        and view not in VIEWS[:2]
    ):
        return error("请核对对象、内容和来源。个人认知仅主持可见，公开消息请单独登记。")
    before = read(world, kind, subject, view, slot)
    if (
        before
        and before["value"] == value
        and before["public"] == public
        and not correction
        and before["sender"] == sender
    ):
        return before
    if view == "事实" and before and not correction:
        prior = before["value"]
        if before.get("oracle") and prior != value:
            return error("该事实已有裁定，请填写实际变化或纠错依据。")
        if (
            (
                prior
                in (
                    "死亡",
                    "已死亡",
                    "失踪",
                    "部分烧毁",
                    "烧毁",
                    "摧毁",
                    "已消耗",
                    "已损毁",
                    "断裂",
                )
                and value in ("完好", "存活", "正常", "在场", "可用", "正常使用", "通行")
            )
            or kind == "物品"
            and slot == "持有人"
            and prior != value
        ):
            return error(f"原记录为「{prior}」，请填写转移、修复或纠错依据。")
    if view == "事实" and kind == "人物" and slot == "位置":
        if (
            before
            and before["at"] == world.now
            and before["value"] != value
            and not correction
            and subject != "调查员"
        ):
            return error("同一时刻出现冲突行程，请核对位置。")
        problem = movement(world, subject, value, correction)
        if problem:
            return problem
    row = dict(
        kind=kind,
        subject=subject,
        view=view,
        slot=slot,
        value=value,
        basis=basis,
        sender=sender,
        public=public,
        correction=correction,
        at=world.now,
        source=world.source,
    )
    world.private.setdefault("memories", []).append(row)
    return row


def migrate(private):
    """Old rulings had no typed subject. Keep their provenance without guessing one."""
    legacy = private.get("oracleFacts")
    if not legacy:
        return
    rows = private.setdefault("memories", [])
    for item in legacy:
        rows.append(
            dict(
                kind="事件",
                subject="旧裁定",
                view="事实",
                slot=item["ref"],
                value="是" if item["answer"] else "否",
                basis=item["basis"],
                sender="",
                public=False,
                correction=item["change"],
                at=item["minute"],
                source=item["source"],
                oracle=item,
            )
        )
    del private["oracleFacts"]


def question_key(text):
    return "".join(c for c in normalized(text) if c.isalnum())


def lookup(rows, key, ref, question):
    """Historical aliases identify a slot, never an obsolete value."""
    matches = set()
    query = question_key(question)
    for row in rows:
        detail = row.get("oracle")
        if detail and (detail["ref"] == ref or question_key(detail["question"]) == query):
            if "identity" in detail and row_key(row)[:2] != key[:2]:
                return error("原裁定属于其他对象，请用 recall_world 核对编号和问题。")
            matches.add(row_key(row))
        if row_key(row) == key:
            matches.add(key)
    if len(matches) > 1:
        return error("编号、问题与世界记录指向不同属性，请先用 recall_world 核对。")
    if matches:
        return next(row for row in reversed(rows) if row_key(row) in matches)
    return None


def resolve_unknown(world, kind, subject, slot, ref, question, temporary, change, draw):
    """Only the world layer authorizes a draw and commits the resulting fact."""
    if (
        kind not in KINDS
        or not label(subject, 80)
        or not label(slot, 80)
        or not question_key(question)
    ):
        return error("请核对对象类别、名称、属性和问题。")
    key = identity(kind, subject, "事实", slot)
    rows = world.private.get("memories", [])
    old = lookup(rows, key, ref, question)
    if old and "error" in old:
        return old
    previous = old.get("oracle") if old else None
    if old and not change:
        if previous:
            return dict(previous, reused=True)
        return dict(reused=True, fact=old)
    if change and (
        not previous
        or row_key(old) != key
        or previous["ref"] != ref
        or not previous["temporary"]
        or not temporary
        or world.now <= old["at"]
        or world.source <= old["source"]
    ):
        return error("仅已推进时间的后续行动可按原属性和编号重新裁定临时状态。")
    result = draw(key, previous["question"] if previous else question)
    if "error" in result:
        return result
    row = record(
        world,
        kind,
        subject,
        "事实",
        slot,
        "是" if result["answer"] else "否",
        result["basis"],
        correction=result["change"],
    )
    if "error" in row:
        return row
    row["oracle"] = result
    return dict(result)
