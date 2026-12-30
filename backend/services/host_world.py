"""Branch-local game time, off-screen appointments and private plot reminders."""

from datetime import datetime, timedelta
import re

from . import world_memory, world_calendar
from .keeper import error, integer, label


def specs(tool):
    word, num = {"type": "string"}, {"type": "integer"}
    return (
        *world_memory.specs(tool),
        *world_calendar.specs(tool),
        tool(
            "prep_review",
            "分页查看尚未自动安排的私有备团事项。offset 首次为 0，按 next 继续。",
            offset=num,
        ),
        tool(
            "resolve_prep_review",
            "核对备团事项。确认已发生用 resolve，已排除用 cancel，已用其他编号安排同名日程用 planned。"
            "reason 记录依据。结案不会代为发放物品或扣除资源。",
            ref=word,
            action=dict(word, enum=["resolve", "cancel", "planned"]),
            reason=word,
        ),
        tool(
            "advance_time",
            "推进剧情分钟数，每轮一次。start 仅首次确定时填 HH:MM，否则空字符串。"
            "可用 0 分钟初始化。返回到期事件与伏笔提醒。",
            minutes=num,
            start=word,
        ),
        tool(
            "schedule_event",
            "安排 after 分钟后发生的事件。ref 唯一英文编号。npc 填已登记 NPC 编号，"
            "place 填到时前往地点；非人物事件两者均空。note 仅主持可见。",
            ref=word,
            after=num,
            npc=word,
            place=word,
            note=word,
        ),
        tool(
            "finish_event",
            "到期事件确认后用 resolve，事前取消用 cancel。result 记私有结果。"
            "涉及资源、线索等仍须用对应工具，不重复结算。",
            ref=word,
            action={"type": "string", "enum": ["resolve", "cancel"]},
            result=word,
        ),
        tool(
            "track_thread",
            "逐条登记私有伏笔，ref 用稳定英文编号。note 记录内容。scene 精确地点、"
            "keyword 玩家行动或新线索关键词、after 分钟、event 日程编号任一满足即提醒。"
            "不用的填空串或 0。无条件时手动跟踪。",
            ref=word,
            note=word,
            scene=word,
            keyword=word,
            after=num,
            event=word,
        ),
        tool(
            "close_thread",
            "已回收的伏笔用 resolved，剧情放弃用 dropped。result 记依据或结果。",
            ref=word,
            action={"type": "string", "enum": ["resolved", "dropped"]},
            result=word,
        ),
        tool(
            "world_status",
            "查询日程与伏笔。ref 为空查看全部当前日程摘要、提醒与待办，填编号查看单条含已结案记录。",
            ref=word,
        ),
        tool(
            "world_archive",
            "检索已结案的日程与伏笔，包括已取消或放弃的记录。keyword 为空浏览全部。"
            "offset 首次为 0，按 next 继续。只供主持核对，不得复述私密记录。",
            keyword=word,
            offset=num,
        ),
    )


GUIDE = (
    world_calendar.GUIDE
    + world_memory.GUIDE
    + """
world 是本分支的私有游戏时间、日程与伏笔。按剧情实际耗时 advance_time，等待玩家、场外询问不走时。
首次有明确钟点时初始化，否则可按相对分钟推进。场外行程、周期、限时及可能中断行动的事件优先用 plan_event；仅需提醒时用 schedule_event。
按时间处理 due，NPC 位置已由程序更新，blocked 表示需核实受伤或参战情况。仅在有依据时结算并 finish_event。
world.prepReview 为待核实的备团事项。先查 prep_review 和原文，未到期也可按依据取消或转为同名 plan_event。
到期会中断，核对前置、取消条件和人物认知后再 resolve_prep_review。已结案勿再登记，resolve 只确认事件完成。
重要的未解承诺与伏笔用 track_thread 逐条记录，避免重复登记。检查 triggered 提醒，提醒本身不代表玩家已经发现。
仅在剧情真正回收后 close_thread。用 world_archive 核对旧事，避免重复发放或再次结算。
日程、伏笔及编号不对玩家公开，不照抄私有记录。
"""
)


def valid_ref(value):
    return isinstance(value, str) and re.fullmatch(r"[a-z][a-z0-9_-]{0,39}", value)


def display(origin, elapsed):
    if not origin:
        days, minutes = divmod(elapsed, 1440)
        return "已过" + (f"{days}天" if days else "") + f"{minutes // 60}小时{minutes % 60}分"
    if re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d", origin):
        try:
            return (
                datetime.strptime(origin, "%Y-%m-%d %H:%M") + timedelta(minutes=elapsed)
            ).strftime("%Y-%m-%d %H:%M")
        except (ValueError, OverflowError):
            pass
    match = re.fullmatch(r"(?:(次日|第([0-9]{1,8})天) )?([01]?\d|2[0-3]):([0-5]\d)", origin)
    if not match:
        return f"{origin}（+{elapsed}分钟）"
    day = 2 if match[1] == "次日" else int(match[2] or 1)
    days, minute = divmod(int(match[3]) * 60 + int(match[4]) + elapsed, 1440)
    prefix = f"第{day + days}天 " if day + days > 1 else ""
    return f"{prefix}{minute // 60:02}:{minute % 60:02}"


class World:
    def __init__(self, private, state, reply, source, action):
        world_memory.migrate(private)
        self.private, self.reply, self.source = private, reply, source
        self.state = state
        self.scene, self.action = state.get("scene", ""), action
        self.world = private.get("world") or dict(
            origin=state.get("time") or "", minute=0, records={}
        )
        self.records = self.world["records"]
        self.initialized = False
        self.stopped = ""
        self.now = self.world["minute"]
        # Old prepared checkpoints only contain timed reminders. Preserve the
        # original minute and ask the keeper to decide, never infer an effect.
        if source != "prep":
            for row in self.records.values():
                if (
                    row.get("source") == "prep"
                    and row["kind"] == "event"
                    and row["status"] in ("scheduled", "due")
                ):
                    name, _, trigger = row["note"].partition(" · ")
                    self.world.setdefault("prepReview", {}).setdefault(
                        row["ref"],
                        dict(
                            ref=row["ref"],
                            name=name,
                            kind="事件",
                            reason="旧版备团提醒，核对原文后再结案",
                            at=row["at"],
                            requires=[],
                            trigger=trigger,
                            cancel="",
                        ),
                    )
        self.refresh()

    def refresh(self):
        scene = self.reply.get("scene", self.scene)
        evidence = [
            self.action,
            *(v for clue in self.reply["clues"] for v in (clue["name"], clue["text"])),
        ]
        for row in sorted(self.records.values(), key=lambda r: r.get("at", 0)):
            if row["status"] != "scheduled" or row["at"] > self.now:
                continue
            row.update(status="due", triggered=self.source)
            if row["npc"]:
                ref = row["npc"]
                npc = self.private.get("npcs", {}).get(ref)
                if not npc or "error" in world_memory.record(
                    self, "人物", npc.get("name") or ref, "事实", "位置", row["place"], row["note"]
                ):
                    row["blocked"] = True
        for row in self.records.values():
            if row["status"] != "open":
                continue
            event = self.records.get(row["event"]) or self.world.get("plans", {}).get(
                row["event"], {}
            )
            if (
                (row.get("at") is not None and row["at"] <= self.now)
                or (row["scene"] and row["scene"] == scene)
                or (
                    row["keyword"]
                    and any(row["keyword"].casefold() in s.casefold() for s in evidence)
                )
                or event.get("status") in ("due", "resolved")
            ):
                row.update(status="triggered", triggered=self.source)

    def status(self, ref="", *, expanded=False):
        if ref != "":
            if valid_ref(ref) and ref in self.world.get("plans", {}):
                return dict(self.world["plans"][ref])
            if not valid_ref(ref) or ref not in self.records:
                return error("未找到该条记录。")
            return dict(self.records[ref])
        active = sorted(
            (
                r
                for r in self.records.values()
                if r["status"] in ("scheduled", "due", "open", "triggered")
            ),
            key=lambda r: (r["status"] not in ("due", "triggered"), r.get("at", 10**12)),
        )
        result = dict(
            minute=self.now,
            time=self.world.get("time", self.world["origin"]),
            records=[dict(row) for row in active],
            **world_calendar.context(self, expanded=expanded),
        )
        if self.world.get("prepReview"):
            pending = self.prep_review(0, brief=True)
            if pending["total"]:
                result["prepReview"] = pending
        return result

    def prep_review(self, offset: int, brief: bool = False) -> dict:
        pending = [r for r in self.world.get("prepReview", {}).values() if "closed" not in r]
        if not integer(offset, 0, len(pending)):
            return error("请核对待审事项位置。")
        pending.sort(key=lambda r: (r["at"] is None, r["at"], r["ref"]))
        end = offset + (3 if brief else 8)
        items = []
        for row in pending[offset:end]:
            item = {k: row[k] for k in ("ref", "name", "reason", "at")} if brief else dict(row)
            item["due"] = item["at"] is not None and item["at"] <= self.now
            items.append(item)
        return dict(total=len(pending), items=items, next=end if end < len(pending) else None)

    def resolve_review(self, ref: str, action: str, reason: str) -> dict:
        row = self.world.get("prepReview", {}).get(ref) if isinstance(ref, str) else None
        if (
            not row
            or "closed" in row
            or action not in ("resolve", "cancel", "planned")
            or not label(reason, 160)
        ):
            return error("请核对待审编号、处理方式和依据，已核对事项不能重复结案。")
        if action == "planned":
            if row["kind"] != "事件" or not any(
                world_memory.normalized(plan["title"]) == world_memory.normalized(row["name"])
                and plan["status"] in ("scheduled", "waiting", "resolved")
                for plan in self.world.get("plans", {}).values()
            ):
                return error("请先用不同编号安排同名日程。")
        if action == "resolve" and row["kind"] == "事件":
            if row["at"] is not None and row["at"] > self.now:
                return error("事件尚未到期。")
            if any(
                world_memory.value(self, "事件", title, "事实", "状态") != "已完成"
                for title in row["requires"]
            ):
                return error("前置事件尚未完成，请先核对。")
            result = world_memory.record(
                self, "事件", row["name"], "事实", "状态", "已完成", reason
            )
            if "error" in result:
                return result
        status = {"resolve": "resolved", "cancel": "cancelled", "planned": "planned"}[action]
        row.update(status=status, result=reason, closed=self.source)
        if ref in self.records and self.records[ref].get("source") == "prep":
            self.records[ref].update(
                status="resolved" if action == "resolve" else "cancelled",
                result=reason,
                closed=self.source,
            )
            self.refresh()
        return dict(row)

    def act(self, name, **args):
        if name == "prep_review":
            return self.prep_review(args.get("offset"))
        if (
            name == "finish_event"
            and valid_ref(args.get("ref"))
            and args["ref"] in self.records
            and self.records[args["ref"]].get("source") == "prep"
            and args["ref"] in self.world.get("prepReview", {})
        ):
            if args.get("action") not in ("resolve", "cancel"):
                return error("请核对结案方式。")
            result = self.act(
                "resolve_prep_review",
                ref=args["ref"],
                action=args["action"],
                reason=args.get("result"),
            )
            if "error" in result:
                return result
            return {**result, **self.records[args["ref"]]}
        if (
            name == "plan_event"
            and isinstance(args.get("ref"), str)
            and args["ref"] in self.world.get("prepReview", {})
        ):
            return error("该编号用于备团复核，请用不同编号安排同名日程。")
        if name == "calendar_month":
            try:
                return world_calendar.calendar_month(self, args.get("month"))
            except (OverflowError, ValueError):
                return error("月份超出范围。")
        if name == "advance_until":
            date = world_calendar.parse(args.get("date"))
            now = world_calendar.date_at(self, self.now)
            if not now or not date or date <= now:
                return error("请先初始化日期并选择未来的时间。")
            return self.act(
                "advance_time", minutes=int((date - now).total_seconds() // 60), start=""
            )
        if name not in (
            "plan_event",
            "cancel_plan",
            "set_calendar",
            "advance_time",
            "record_world",
            "resolve_prep_review",
        ):
            return self._act(name, **args)
        if self.stopped and name == "advance_time":
            return error("本轮已中断，请等待回应。")
        # A rejected command cannot leak a partial schedule, clock or NPC move into this turn.
        from copy import copy, deepcopy

        trial = copy(self)
        trial.world = deepcopy(self.world)
        trial.records = trial.world["records"]
        trial.private = dict(
            self.private,
            world=trial.world,
            npcs=deepcopy(self.private.get("npcs", {})),
            memories=list(self.private.get("memories", [])),
        )
        trial.reply = dict(self.reply)
        try:
            result = trial._act(name, **args)
            if "error" in result:
                return result
            if name != "advance_time" and not trial.stopped:
                world_calendar.settle(trial)
        except (ValueError, OverflowError, KeyError, TypeError, AttributeError):
            return error("日期越界、事件过多或参数无效，未执行本次操作。")
        self.world, self.records, self.now, self.stopped = (
            trial.world,
            trial.records,
            trial.now,
            trial.stopped,
        )
        self.private["world"] = self.world
        if trial.private["memories"]:
            self.private["memories"] = trial.private["memories"]
        for ref, npc in trial.private["npcs"].items():
            self.private["npcs"][ref].update(npc)
        self.initialized = trial.initialized
        self.reply.update(trial.reply)
        if self.stopped:
            return dict(result, stopped=self.stopped)
        return result

    def _act(self, name, **args):
        if name == "resolve_prep_review":
            return self.resolve_review(**args)
        if name in ("plan_event", "cancel_plan", "set_calendar"):
            return world_calendar.command(self, name, args)
        if name == "record_world":
            return world_memory.record(self, **args)
        if name == "recall_world":
            return world_memory.recall(self.private, args["keyword"])
        if name == "npc_view":
            return world_memory.recall(self.private, args["subject"], True)
        if name == "world_status":
            return self.status(**args, expanded=True)
        if name == "world_archive":
            keyword, offset = args["keyword"], args["offset"]
            if (keyword != "" and not label(keyword, 80)) or not integer(
                offset, 0, len(self.records) + len(self.world.get("timeline", []))
            ):
                return error("请核对检索词与位置。")
            found = [
                r
                for r in self.records.values()
                if "closed" in r
                and any(
                    keyword.casefold() in val.casefold()
                    for val in r.values()
                    if isinstance(val, str)
                )
            ]
            found.extend(
                dict(r, closed=r["source"])
                for r in self.world.get("timeline", [])
                if keyword.casefold()
                in (r["title"] + " " + r["result"] + " " + r["ref"]).casefold()
            )
            found.sort(
                key=lambda row: (str(row["closed"]).zfill(12), row.get("at", 0)), reverse=True
            )
            return dict(
                records=found[offset : offset + 6],
                next=offset + 6 if offset + 6 < len(found) else None,
            )
        if name == "advance_time":
            minutes, start = args["minutes"], args["start"]
            if (
                not integer(minutes, 0, 525600)
                or ("time" in self.reply and not self.initialized)
                or not isinstance(start, str)
                or (not minutes and not start)
                or (
                    start
                    and (
                        self.world["origin"]
                        or self.now
                        or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", start)
                    )
                )
            ):
                return error("请核对初始时间和经过分钟数，每轮只能推进一次。")
            if start:
                self.world["origin"] = start
            self.initialized = False
            boundary = next(iter(self.prep_review(0, brief=True)["items"]), None)
            if boundary and boundary["at"] is not None:
                minutes = min(minutes, max(0, boundary["at"] - self.now))
            world_calendar.advance(self, minutes)
            if (
                boundary
                and boundary["at"] is not None
                and boundary["at"] <= self.now
                and not self.stopped
            ):
                self.stopped = "待核实 · " + boundary["name"]
                self.world["lastStop"] = dict(title=self.stopped, at=self.now, source=self.source)
            self.reply["time"] = self.world["time"] = display(self.world["origin"], self.now)
        else:
            ref = args["ref"]
            if not valid_ref(ref):
                return error("编号须以小写英文字母开头，最长 40 位。")
            if name in ("finish_event", "close_thread"):
                row = self.records.get(ref)
                action = args["action"]
                allowed = (
                    {"resolve": ("due",), "cancel": ("scheduled",)}
                    if name == "finish_event"
                    else {"resolved": ("open", "triggered"), "dropped": ("open", "triggered")}
                )
                if (
                    not row
                    or not isinstance(action, str)
                    or row["status"] not in allowed.get(action, ())
                    or not label(args["result"], 160)
                ):
                    return error("记录未到期、已处理或缺少结案依据。")
                status = {"resolve": "resolved", "cancel": "cancelled"}.get(action, action)
                row.update(status=status, result=args["result"], closed=self.source)
            else:
                if (
                    ref in self.records
                    or ref in self.world.get("plans", {})
                    or ref in self.world.get("prepReview", {})
                    or len(self.records) >= 512
                    or len(self.status()["records"]) >= 24
                    or not label(args["note"], 160)
                    or not integer(args["after"], 0, 525600)
                ):
                    return error("编号重复、记录已满或内容无效。请核对日程与伏笔。")
                row = dict(
                    ref=ref,
                    note=args["note"],
                    source=self.source,
                    kind="event" if name == "schedule_event" else "thread",
                )
                if args["after"]:
                    row["at"] = self.now + args["after"]
                if name == "schedule_event":
                    npc, place = args["npc"], args["place"]
                    if (
                        not args["after"]
                        or not isinstance(npc, str)
                        or not isinstance(place, str)
                        or (npc and npc not in self.private.get("npcs", {}))
                        or (place and not label(place, 80))
                        or (place and not npc)
                        or (npc and not place)
                    ):
                        return error(
                            "请提供未来时间、已登记人物与目的地，普通事件人物和地点均留空。"
                        )
                    if npc and any(
                        r.get("npc") == npc
                        and r.get("at") == row["at"]
                        and r["status"] == "scheduled"
                        for r in self.records.values()
                    ):
                        return error("该人物此时已有行程。")
                    row.update(status="scheduled", npc=npc, place=place)
                else:
                    scene, keyword, event = args["scene"], args["keyword"], args["event"]
                    if any(v != "" and not label(v, 80) for v in (scene, keyword, event)) or (
                        event
                        and (
                            self.records.get(event) or self.world.get("plans", {}).get(event, {})
                        ).get("status")
                        not in ("scheduled", "due", "waiting")
                    ):
                        return error("请核对地点、关键词或关联日程。")
                    row.update(status="open", scene=scene, keyword=keyword, event=event)
                self.records[ref] = row
        self.private["world"] = self.world
        self.refresh()
        return self.status() if name == "advance_time" else self.status(args["ref"])
