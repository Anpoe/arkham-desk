"""Advance the branch clock at event boundaries. Conditions read world memory only."""

from calendar import monthrange
from datetime import datetime, timedelta
from copy import deepcopy

from . import world_memory as memory
from .keeper import error, integer, label

FORMAT = "%Y-%m-%d %H:%M"
REPEATS = ("一次", "每天", "工作日", "每周", "每月")
OPS = ("等于", "不等于", "至少", "至多", "已记录", "未记录")
GUIDE = """
plan_event 建立条件、周期或中断事件。after 为距现在的分钟，-1 表示等待条件满足再计 delay 分钟。
needs 按 anyOf 判定任一或全部，cancel 任一满足即取消。每条按世界记录的 kind/subject/view/slot/op/value 查询。
effects 同样格式，op 填等于，写入实际后果，非事实只写个人认知。可用事件名、事实、状态、已完成连接下一步；
人物位置用位置，死亡用生死。按人物知情判断报警，不要把获救视为医院已知。需要裁量或玩家应对时 interrupt 为真。
时间推进遇到 stopped 必须停在实际时刻叙述、等待下一次回应。blocked 需核对后修改或取消，不能假定发生。
设置完整日期用 set_calendar 填当前 YYYY-MM-DD HH:MM，未明确日期不得猜测。
"""


def specs(tool):
    word, num, flag = {"type": "string"}, {"type": "integer"}, {"type": "boolean"}
    fields = dict(
        kind=dict(word, enum=list(memory.KINDS)),
        subject=word,
        view=dict(word, enum=list(memory.VIEWS)),
        slot=word,
        op=dict(word, enum=list(OPS)),
        value=word,
    )
    rules = dict(
        type="array",
        items=dict(
            type="object", properties=fields, required=list(fields), additionalProperties=False
        ),
    )
    return (
        tool(
            "advance_until", "推进至目标日期或更早的中断。date 格式 YYYY-MM-DD HH:MM。", date=word
        ),
        tool("calendar_month", "按公历月份展开计划和执行记录，月格式 YYYY-MM。", month=word),
        tool("set_calendar", "为相对时间指定当前日期与时刻。", date=word),
        tool(
            "plan_event",
            "安排日程。ref 唯一英文编号，title 事件名，place、npc 无则空，npc 填人物名，"
            "同时填写二者表示移动。public 只公开日程名和时间。replace 仅修改未完成日程时为真。",
            ref=word,
            title=word,
            after=num,
            delay=num,
            repeat=dict(word, enum=list(REPEATS)),
            needs=rules,
            cancel=rules,
            effects=rules,
            anyOf=flag,
            place=word,
            npc=word,
            interrupt=flag,
            public=flag,
            replace=flag,
        ),
        tool("cancel_plan", "取消后续日程，保留已发生的历史。", ref=word, reason=word),
    )


def parse(value):
    try:
        return datetime.strptime(value, FORMAT)
    except (ValueError, TypeError):
        return None


def date_at(world, minute):
    origin = parse(world.world["origin"])
    return origin + timedelta(minutes=minute) if origin else None


def next_at(world, row):
    interval = row["repeat"]
    if interval == "一次":
        return None
    date = date_at(world, row["at"])
    if interval == "每月":
        year, month = date.year + date.month // 12, date.month % 12 + 1
        new = date.replace(year=year, month=month, day=min(row["day"], monthrange(year, month)[1]))
        return row["at"] + (new - date).days * 1440
    days = 7 if interval == "每周" else 1
    if interval == "工作日":
        while (date + timedelta(days=days)).weekday() >= 5:
            days += 1
    return row["at"] + days * 1440


def check_rule(rule, effect):
    if not isinstance(rule, dict) or set(rule) != {
        "kind",
        "subject",
        "view",
        "slot",
        "op",
        "value",
    }:
        return False
    return (
        rule["kind"] in memory.KINDS
        and rule["view"] in memory.VIEWS
        and (rule["kind"] == "人物" or rule["view"] in memory.VIEWS[:2])
        and all(label(rule[k], 80) for k in ("slot", "subject"))
        and rule["op"] in (("等于",) if effect else OPS)
        and (label(rule["value"], 360) or rule["op"] in OPS[-2:] and rule["value"] == "")
        and (rule["op"] not in ("至少", "至多") or rule["value"].lstrip("-").isdecimal())
    )


def matches(world, rule):
    actual = memory.value(world, rule["kind"], rule["subject"], rule["view"], rule["slot"])
    op, expected = rule["op"], rule["value"]
    if op == "未记录":
        return actual is None
    if actual is None:
        return False
    if op == "已记录":
        return True
    if op in ("至少", "至多"):
        try:
            return int(actual) >= int(expected) if op == "至少" else int(actual) <= int(expected)
        except ValueError:
            return False
    return (memory.normalized(actual) == memory.normalized(expected)) == (op == "等于")


def ready(world, row):
    return not row["needs"] or (any if row["anyOf"] else all)(
        matches(world, c) for c in row["needs"]
    )


def plan(
    world,
    ref,
    title,
    after,
    delay,
    repeat,
    needs,
    cancel,
    effects,
    anyOf,
    place,
    npc,
    interrupt,
    public,
    replace,
):
    from .host_world import valid_ref

    plans = world.world.setdefault("plans", {})
    old = plans.get(ref) if valid_ref(ref) else None
    if (
        not valid_ref(ref)
        or ref in world.records
        or not label(title, 80)
        or not all(isinstance(v, bool) for v in (anyOf, interrupt, public, replace))
        or not integer(after, -1, 5256000)
        or not integer(delay, 0, 525600)
        or repeat not in REPEATS
        or after == -1
        and (not needs or repeat != "一次")
        or after >= 0
        and delay
        or any(v != "" and not label(v, 80) for v in (place, npc))
        or any(
            not isinstance(group, list)
            or len(group) > 12
            or not all(check_rule(r, group is effects) for r in group)
            for group in (needs, cancel, effects)
        )
    ):
        return error("请核对日程名称、触发时间、条件与后果。")
    if any(
        p["ref"] != ref and memory.normalized(p["title"]) == memory.normalized(title)
        for p in plans.values()
    ):
        return error("已有同名事件，请区分事件名称，避免后续条件误触发。")
    if (
        bool(old) != replace
        or old
        and old["status"] not in ("scheduled", "waiting", "blocked")
        or not old
        and sum(p["status"] in ("scheduled", "waiting", "blocked") for p in plans.values()) >= 128
    ):
        return error("编号重复、事件已结束或待处理日程已满。")
    at = world.now + after if after >= 0 else None
    date = date_at(world, at) if at is not None else None
    if repeat in ("工作日", "每月") and not date:
        return error("请先设置完整日期。")
    if repeat == "工作日" and date.weekday() >= 5:
        at += (7 - date.weekday()) * 1440
    if (
        npc
        and place
        and any(
            p["ref"] != ref
            and p["npc"] == npc
            and p["place"]
            and p["at"] == at
            and at is not None
            and p["status"] == "scheduled"
            for p in plans.values()
        )
    ):
        return error("该人物此时已有行程。")
    row = dict(
        ref=ref,
        title=title,
        at=at,
        delay=delay,
        repeat=repeat,
        day=date.day if date else 1,
        needs=needs,
        cancel=cancel,
        effects=effects,
        anyOf=anyOf,
        place=place,
        npc=npc,
        interrupt=interrupt,
        public=public,
        status="scheduled" if at is not None else "waiting",
        source=world.source,
    )
    plans[ref] = row
    world.private["world"] = world.world
    return row


def log(world, row, status, reason):
    row.update(status=status, result=reason)
    if status == "resolved":
        for thread in world.records.values():
            if thread["status"] == "open" and thread.get("event") == row["ref"]:
                thread.update(status="triggered", triggered=world.source)
    world.world.setdefault("timeline", []).append(
        dict(
            ref=row["ref"],
            title=row["title"],
            at=world.now,
            status=status,
            result=reason,
            source=world.source,
            public=row["public"],
        )
    )


def execute(world, row):
    # Validate the entire occurrence on an isolated write set before publishing any changes.
    from copy import copy

    staged = copy(world)
    staged.private = dict(
        world.private,
        memories=list(world.private.get("memories", [])),
        npcs=deepcopy(world.private.get("npcs", {})),
    )
    reason = row["title"]
    if row["place"] and row["npc"]:
        result = memory.record(staged, "人物", row["npc"], "事实", "位置", row["place"], reason)
        if "error" in result:
            return result["error"]
    for rule in row["effects"]:
        result = memory.record(staged, **{k: v for k, v in rule.items() if k != "op"}, basis=reason)
        if "error" in result:
            return result["error"]
    result = memory.record(
        staged, "事件", row["title"], "事实", "状态", "已完成", reason, public=row["public"]
    )
    if "error" in result:
        return result["error"]
    world.private["memories"] = staged.private["memories"]
    for k, npc in staged.private["npcs"].items():
        world.private["npcs"][k].update(npc)
    return ""


def settle(world):
    plans = world.world.get("plans", {})
    # Each pass either terminates or consumes one occurrence. A repeat is strictly in the future.
    if world.stopped or any(p["status"] == "blocked" for p in plans.values()):
        return
    for _ in range(len(plans) + 1):
        due = []
        for row in plans.values():
            if row["status"] not in ("scheduled", "waiting"):
                continue
            if any(matches(world, r) for r in row["cancel"]):
                log(world, row, "cancelled", "满足取消条件")
                continue
            if row["status"] == "waiting" and ready(world, row):
                row.update(status="scheduled", at=world.now + row["delay"])
            if row["status"] == "scheduled" and row["at"] <= world.now:
                due.append(row)
        if not due:
            return
        row = min(due, key=lambda r: (not ready(world, r), r["at"], r["ref"]))
        if ready(world, row):
            issue = execute(world, row)
            if issue:
                log(world, row, "blocked", issue)
                return
            log(world, row, "resolved", "已完成")
        else:
            log(world, row, "skipped", "到期时前置条件不成立")
        upcoming = next_at(world, row)
        stop = row["interrupt"] and row["status"] == "resolved"
        if upcoming is not None:
            row.update(status="scheduled", at=upcoming)
            row.pop("result", None)
        if stop:
            world.stopped = row["title"]
            world.world["lastStop"] = dict(title=row["title"], at=world.now, source=world.source)
            return


def advance(world, minutes):
    world.world.pop("lastStop", None)
    target = world.now + minutes
    date_at(world, target)
    plans = world.world.get("plans", {})
    for _ in range(4096):
        world.refresh()
        if not any(p["status"] == "blocked" for p in plans.values()):
            settle(world)
        blocked = next((p for p in plans.values() if p["status"] == "blocked"), None)
        if blocked:
            world.stopped = blocked["title"] + " · " + blocked["result"]
        if world.stopped or world.now == target:
            break
        times = [
            r["at"]
            for group in (world.records, plans)
            for r in group.values()
            if r["status"] == "scheduled" and world.now < r["at"] <= target
        ]
        world.now = min(times, default=target)
        world.world["minute"] = world.now
    else:
        raise ValueError("过多事件")


def command(world, name, args):
    if name == "plan_event":
        return plan(world, **args)
    if name == "cancel_plan":
        row = world.world.get("plans", {}).get(args["ref"])
        if (
            not row
            or row["status"] not in ("scheduled", "waiting", "blocked")
            or not label(args["reason"], 160)
        ):
            return error("日程已结束或缺少取消依据。")
        log(world, row, "cancelled", args["reason"])
        return row
    date = parse(args["date"])
    if not date or parse(world.world["origin"]) or "time" in world.reply:
        return error("请指定有效日期。已有完整日期时请使用推进至。")
    world.initialized = True
    world.world["origin"] = (date - timedelta(minutes=world.now)).strftime(FORMAT)
    world.reply["time"] = world.world["time"] = date.strftime(FORMAT)
    world.private["world"] = world.world
    return world.status()


def calendar_month(world, month, manual=True):
    if (
        not label(month, 7)
        or len(month) != 7
        or not parse(month + "-01 00:00")
        or not date_at(world, 0)
    ):
        return error("请先设置日期，月份格式为 YYYY-MM。")
    start = parse(month + "-01 00:00")
    end = start + timedelta(days=monthrange(start.year, start.month)[1])
    agenda = []
    for p in world.world.get("plans", {}).values():
        if p["status"] != "scheduled" or not (manual or p["public"]):
            continue
        item = dict(p)
        at = item["at"]
        # Jump over whole weeks without simulating future world changes.
        if p["repeat"] != "一次" and date_at(world, at) < start:
            diff = (start - date_at(world, at)).days
            if p["repeat"] == "每月":
                d = date_at(world, at)
                day = min(item["day"], monthrange(start.year, start.month)[1])
                at += (start.replace(day=day) - d.replace(hour=0, minute=0)).days * 1440
            else:
                at += max(0, diff // 7) * 10080
        while at is not None and date_at(world, at) < end:
            if date_at(world, at) >= start:
                entry = {
                    "title": p["title"],
                    "at": at,
                    "repeat": p["repeat"],
                    "status": p["status"],
                }
                if manual:
                    entry["ref"] = p["ref"]
                agenda.append(entry)
            item["at"] = at
            at = next_at(world, item)
    history = [
        r
        for r in world.world.get("timeline", [])
        if start <= date_at(world, r["at"]) < end
        and (manual or r["public"] and r["status"] == "resolved")
    ]
    return dict(
        agenda=sorted(agenda, key=lambda r: r["at"]),
        history=history
        if manual
        else [{k: r[k] for k in ("title", "at", "status")} for r in history],
    )


def context(world, *, expanded=False):
    prior = world.world.get("lastStop")
    if not world.world.get("plans") and not prior and not world.stopped:
        return {}
    data = summary(world, True)
    # A previous interruption explains the scene, it does not pause the player's response.
    data["stopped"] = world.stopped
    if prior and not world.stopped:
        data["previousStop"] = dict(title=prior["title"], at=prior["at"])
    data["timeline"] = data["timeline"][-8:]
    plans = sorted(data["plans"], key=lambda row: row["status"] != "blocked")
    if len(plans) > 24:
        data["planCount"] = len(plans)
    data["plans"] = [
        {k: r[k] for k in ("title", "ref", "status", "at", "repeat", "interrupt")}
        for r in (plans if expanded else plans[:24])
    ]
    return data


def summary(world, manual):
    plans = world.world.get("plans", {}).values()
    active = [r for r in plans if r["status"] in ("waiting", "scheduled", "blocked")]
    history = world.world.get("timeline", [])
    if not manual:
        active = [
            dict(title=r["title"], at=r["at"], repeat=r["repeat"], status=r["status"])
            for r in active
            if r["public"] and r["status"] == "scheduled"
        ]
        history = [
            dict(title=r["title"], at=r["at"], status=r["status"])
            for r in history
            if r["public"] and r["status"] == "resolved"
        ]
    return dict(
        plans=sorted(active, key=lambda r: r["at"] if r["at"] is not None else 10**12),
        timeline=history[-80:],
        stopped=(world.stopped or world.world.get("lastStop", {}).get("title", ""))
        if manual
        else "",
    )
