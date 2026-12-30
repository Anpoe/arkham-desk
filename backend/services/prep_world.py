"""Validate source-backed opening facts and use the live world's own rules to stage them."""

from copy import deepcopy
from typing import Any

from pydantic import Field

from . import host_world, world_calendar as calendar, world_memory as memory
from .keeper import label
from .prep_tasks import Strict


class Assertion(Strict):
    kind: str = Field(json_schema_extra={"enum": list(memory.KINDS)})
    subject: str = Field(min_length=1, max_length=80)
    view: str = Field(json_schema_extra={"enum": list(memory.VIEWS)})
    slot: str = Field(min_length=1, max_length=80)
    value: str = Field(max_length=360)


class Fact(Assertion):
    quote: str = Field(min_length=1, max_length=500)
    sender: str = Field(default="", max_length=80)


class Rule(Assertion):
    op: str = Field(default="等于", json_schema_extra={"enum": list(calendar.OPS)})


class Plan(Strict):
    quote: str = Field(min_length=1, max_length=500)
    needs: list[Rule] = Field(default_factory=list, max_length=12)
    cancel: list[Rule] = Field(default_factory=list, max_length=12)
    effects: list[Rule] = Field(default_factory=list, max_length=12)
    delay: int = Field(default=0, ge=0, le=525600, strict=True)
    repeat: str = Field(default="一次", json_schema_extra={"enum": list(calendar.REPEATS)})
    interrupt: bool = Field(default=True, strict=True)
    anyOf: bool = Field(default=False, strict=True)
    place: str = Field(default="", max_length=80)
    npc: str = Field(default="", max_length=80)


def verify(note: Any, source: str) -> None:
    if not note.facts and not note.plan:
        return
    if note.basis != "原文":
        raise ValueError("unsupported world state")
    for fact in note.facts:
        if fact.quote not in source or not calendar.check_rule(
            dict(fact.model_dump(exclude={"quote", "sender"}), op="等于"), True
        ):
            raise ValueError("fact evidence")
        if fact.sender and (
            not label(fact.sender, 80)
            or memory.normalized(fact.sender) == memory.normalized(fact.subject)
            or fact.view not in memory.VIEWS[2:]
        ):
            raise ValueError("sender")
    plan = note.plan
    if not plan:
        return
    if (
        note.kind != "事件"
        or plan.quote not in source
        or plan.repeat not in calendar.REPEATS
        or (plan.repeat == "一次") != (note.repeat == "一次")
        or len(note.requires) + len(plan.needs) > 12
        or (note.requires and plan.anyOf)
        or (note.after and plan.delay)
        or (not note.after and (not note.requires and not plan.needs or plan.repeat != "一次"))
        or plan.npc
        and not plan.place
        or any(not calendar.check_rule(r.model_dump(), False) for r in plan.needs + plan.cancel)
        or any(not calendar.check_rule(r.model_dump(), True) for r in plan.effects)
    ):
        raise ValueError("invalid event plan")
    effects = [memory.row_key(r.model_dump()) for r in plan.effects]
    effects.append(memory.identity("事件", note.name, "事实", "状态"))
    if plan.npc:
        effects.append(memory.identity("人物", plan.npc, "事实", "位置"))
    if len(effects) != len(set(effects)):
        raise ValueError("duplicate event effects")


def review(world: host_world.World, row: dict, reason: str, after: int = 0) -> None:
    detail = row.get("detail") or {}
    world.world.setdefault("prepReview", {})[row["id"]] = dict(
        ref=row["id"],
        name=row["name"],
        kind=row["kind"],
        reason=reason,
        at=world.now + after if after else None,
        requires=detail.get("requires", []),
        trigger=detail.get("trigger", "")[:240],
        cancel=detail.get("cancel", "")[:240],
    )
    world.private["world"] = world.world


def apply_facts(world: host_world.World, entries: list, updating: bool) -> None:
    # Process facts first. An "unrecorded" condition must not fire halfway through the import.
    seen: dict[tuple, tuple] = {}
    for row in entries:
        for fact in row.get("detail", {}).get("facts", []):
            key = memory.row_key(fact)
            assertion = fact["value"], fact["sender"]
            if key in seen and seen[key] != assertion:
                raise ValueError("conflicting opening facts")
            seen[key] = assertion
            if (
                updating
                and memory.value(world, fact["kind"], fact["subject"], fact["view"], fact["slot"])
                is not None
            ):
                # Corrections and established facts outrank a fresh copy of the source.
                continue
            result = memory.record(
                world,
                **{k: v for k, v in fact.items() if k != "quote"},
                basis="备团原文 · " + row["id"],
            )
            if "error" in result:
                raise ValueError("invalid opening fact")


def apply_event(world: host_world.World, row: dict) -> None:
    detail = row.get("detail", {})
    plan = detail.get("plan")
    after = detail.get("after", 0)
    if after:
        # after is relative to the beginning of the adventure, never the edition change.
        if after <= world.now:
            review(world, row, "新增事件的原定时刻已过，核对本分支实际情况")
            world.world["prepReview"][row["id"]]["at"] = world.now
            return
        after -= world.now
    if not plan:
        # Existing books keep their reminders. Unmodelled prose must not become an
        # unconditional effect, and jumping past a dated decision must be impossible.
        if after and not detail.get("requires") and len(world.status()["records"]) < 24:
            result = world.act(
                "schedule_event",
                ref=row["id"],
                after=after,
                npc="",
                place="",
                note=(row["name"] + " · " + detail["trigger"])[:160].strip(),
            )
            if "error" in result:
                raise ValueError("invalid reminder")
        review(world, row, "核对触发、取消条件和实际后果", after)
        return
    # A negative description of a prerequisite can already be encoded by requires
    # or needs. A completely unconditional timer cannot express a written exception.
    if not (plan["cancel"] or plan["needs"] or detail["requires"]) and detail.get(
        "cancel", ""
    ).strip().casefold() not in ("", "无", "无取消条件", "无。", "none"):
        review(world, row, "文字含取消条件，日程未登记条件，核实后再处理", after)
        return
    if plan["repeat"] in ("工作日", "每月") and not calendar.date_at(world, world.now):
        review(world, row, "需核实公历日期后安排周期日程", after)
        return
    args = {k: v for k, v in plan.items() if k != "quote"}
    args["needs"] = [
        dict(kind="事件", subject=name, view="事实", slot="状态", op="等于", value="已完成")
        for name in detail["requires"]
    ] + plan["needs"]
    # Register without settling an incomplete set of sibling events.
    result = calendar.plan(
        world,
        ref=row["id"],
        title=row["name"],
        after=after or -1,
        public=False,
        replace=False,
        **args,
    )
    if "error" in result:
        raise ValueError("invalid schedule")


def initialize(
    book: dict, private: dict | None = None, state: dict | None = None, previous: dict | None = None
) -> dict:
    """Stage on a fresh private state or a caller-owned copy of the current checkpoint."""
    if private is None:
        private = {}
    world = host_world.World(private, state or {}, dict(clues=[]), "prep", "")
    if book.get("start_date") and not world.world["origin"] and not world.now:
        if "error" in world.act("set_calendar", date=book["start_date"]):
            raise ValueError("invalid calendar")
    entries = book["entries"]
    apply_facts(world, entries, previous is not None)
    people = {
        memory.normalized(f["subject"])
        for f in private.get("memories", [])
        if f["view"] in memory.VIEWS[2:]
    }
    for row in entries:
        detail = row.get("detail")
        ref = row["id"]
        if (
            ref in world.records
            or ref in world.world.get("plans", {})
            or ref in world.world.get("prepReview", {})
            or previous is not None
            and previous.get(ref) == row
        ):
            continue
        if row["kind"] == "事件":
            apply_event(world, row)
        elif row["kind"] == "伏笔" and detail:
            if len(world.status()["records"]) >= 24:
                review(world, row, "伏笔提醒已满，需核对追踪条件", detail["after"])
                continue
            result = world.act(
                "track_thread",
                ref=ref,
                after=detail["after"],
                keyword="",
                event="",
                scene="",
                note=(row["name"] + " · " + detail["text"])[:160].strip(),
            )
            if "error" in result:
                raise ValueError("invalid thread")
        elif row["kind"] in ("人物", "NPC") and memory.normalized(row["name"]) not in people:
            review(world, row, "核实人物视角，勿将幕后资料当作本人已知")
    return private


def summary(private: dict, entries: list) -> dict:
    world = private.get("world", {})
    rows = private.get("memories", [])
    personal = sum(r["view"] in memory.VIEWS[2:] for r in rows)
    return dict(
        facts=len(rows) - personal,
        perspectives=personal,
        plans=len(world.get("plans", {})),
        reviews=sum("closed" not in r for r in world.get("prepReview", {}).values()),
        tables=sum(e.get("kind") == "随机表" for e in entries),
    )


def exercise(initial: dict, actors: list, blockers: set) -> list:
    """Walk an isolated timeline, counting only occurrences the engine actually examined."""
    private = deepcopy(initial)
    if "world" not in private:
        return []
    results: dict[str, dict] = {}
    # A repeating trigger may run indefinitely. Exercise its first occurrence and
    # retain the same live event limits on subsequent steps towards other targets.
    for _ in range(256):
        world = host_world.World(private, {"actors": actors}, {"clues": []}, "trial", "")
        timeline = world.world.get("timeline", [])
        before = len(timeline)
        calendar.advance(world, 0)
        active = [
            r
            for group in (world.records, world.world.get("plans", {}))
            for r in group.values()
            if r["status"] == "scheduled" and r["ref"] not in results
        ]
        if active and not world.stopped:
            minutes = min(r["at"] for r in active) - world.now
            if minutes > 0:
                advanced = world.act("advance_time", minutes=minutes, start="")
                if "error" in advanced:
                    blockers.add("事件试跑失败")
                    break
        for r in world.world.get("timeline", [])[before:]:
            if r["status"] == "blocked":
                blockers.add("日程后果与现有事实冲突")
            results.setdefault(r["ref"], dict(ref=r["ref"], elapsed=r["at"], status=r["status"]))
        for r in world.records.values():
            if r["status"] == "due":
                results[r["ref"]] = dict(ref=r["ref"], elapsed=r["at"], status="due")
        if (
            not active
            and not world.stopped
            or any(r["status"] == "blocked" for r in world.world.get("plans", {}).values())
            or any(r["due"] for r in world.prep_review(0, brief=True)["items"])
        ):
            break
    return list(results.values())
