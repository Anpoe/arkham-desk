"""Exercise private preparation through the same calendar and memory used during play."""

from copy import deepcopy

import pytest

from backend.services import (
    prep_book as book,
    prep_progress,
    prep_world,
    random_tables,
    world_memory,
)
from backend.services.host_world import World

FIRE = "旅馆在开场两小时后失火，排险则取消。旅馆火情变为起火，打断休息。"
BRIGADE = "失火十分钟后消防队到场。"
LIE = "医生误以为首领是镇长，真正的首领是警长。"
START = "开场时刻是 1928-02-28 00:00。"
TABLE = "|D2|结果|\n|--|--|\n|1|下雨|\n|2|起雾|"
TEXT = "旅馆。离开。" + FIRE + BRIGADE + LIE + START + TABLE


def item(kind, name, quote, **fields):
    return book.Note(kind=kind, name=name, quote=quote, text=quote, **fields)


def fact(slot, value, **fields):
    return dict(kind="地点", subject="旅馆", view="事实", slot=slot, value=value) | fields


def event(name, quote, after, **fields):
    args = dict(trigger=quote, after=after, repeat="一次", cancel="无") | fields
    return item("事件", name, quote, **args)


def fire():
    return event(
        "失火",
        FIRE,
        120,
        cancel="排险",
        plan=dict(quote=FIRE, cancel=[fact("排险", "已完成")], effects=[fact("火情", "起火")]),
    )


def brigade():
    return event("消防队到场", BRIGADE, 0, requires=["失火"], plan=dict(quote=BRIGADE, delay=10))


def assemble(*notes, **fields):
    chapter = book.Chapter(
        rules="CoC 7",
        notes=[item("场景", "旅馆", "旅馆"), *notes, item("结局", "离开", "离开")],
        **fields,
    )
    book.verify(chapter, TEXT, "coc")
    return book.assemble("coc", [(dict(page=1, start=0, stop=len(TEXT)), chapter)], [])


def play(private):
    return World(private, {}, dict(clues=[]), 1, "")


def test_trigger_interrupt_resumption_and_no_trial_leaks():
    compiled = assemble(brigade(), fire(), start_date="1928-02-28 00:00", start_quote=START)
    trial = book.trial(compiled, [{}])
    assert not trial["blockers"] and not trial["untested"]
    assert trial["world"]["plans"] == 2
    assert [row["elapsed"] for row in trial["tests"]] == [120, 130]
    initial = trial["initial"]
    assert initial["world"]["minute"] == 0 and "memories" not in initial
    assert not initial["world"]["records"] and not initial["world"].get("timeline")
    private = deepcopy(initial)
    world = play(private)
    result = world.act("advance_time", minutes=4320, start="")
    assert result["time"] == "1928-02-28 02:00" and result["stopped"] == "失火"
    assert "error" in world.act("advance_time", minutes=10, start="")
    assert world_memory.value(world, "地点", "旅馆", "事实", "火情") == "起火"
    restored = play(private)
    result = restored.act("advance_until", date="1928-03-01 00:00")
    assert result["minute"] == 130 and result["stopped"] == "消防队到场"
    assert [r["title"] for r in result["timeline"]] == ["失火", "消防队到场"]
    assert not world_memory.projection(private, False)
    assert not initial.get("memories")


def test_cancel_prevents_both_effect_and_chain():
    world = play(book.initialize(assemble(fire(), brigade())))
    world.act("record_world", **fact("排险", "已完成"), basis="检查成功")
    result = world.act("advance_time", minutes=4320, start="00:00")
    assert result["minute"] == 4320 and not result["stopped"]
    assert [r["status"] for r in result["timeline"]] == ["cancelled"]
    assert not world_memory.value(world, "地点", "旅馆", "事实", "火情")


@pytest.mark.parametrize("informed", [True, False])
def test_alarm_reads_the_nurses_actual_knowledge(informed):
    source = (
        "旅馆。护士知道医生失踪。半小时后报警，获悉医生安全则取消，报警后警长获悉医生失踪。离开。"
    )
    nurse = fact("医生", "失踪", kind="人物", subject="护士", view="已知")
    police = dict(nurse, subject="警长")
    chapter = book.Chapter(
        rules="CoC 7",
        notes=[
            item("场景", "旅馆", "旅馆"),
            item("人物", "护士", "护士知道医生失踪", facts=[dict(nurse, quote="护士知道医生失踪")]),
            event(
                "报警",
                "半小时后报警",
                30,
                cancel="获悉医生安全则取消",
                plan=dict(
                    quote="半小时后报警，获悉医生安全则取消，报警后警长获悉医生失踪",
                    needs=[nurse],
                    cancel=[dict(nurse, value="安全")],
                    effects=[police],
                ),
            ),
            item("结局", "离开", "离开"),
        ],
    )
    book.verify(chapter, source, "coc")
    compiled = book.assemble("coc", [(dict(start=0, stop=len(source), page=1), chapter)], [])
    initial = book.trial(compiled, [{}])["initial"]
    world = play(initial)
    world.act(
        "record_world",
        kind="人物",
        subject="医生",
        view="事实",
        slot="处境",
        value="获救",
        basis="营救成功",
    )
    if informed:
        world.act("record_world", **dict(nurse, value="安全"), sender="医生", basis="本人来电")
    result = world.act("advance_time", minutes=60, start="")
    assert result["timeline"][0]["status"] == ("cancelled" if informed else "resolved")
    assert bool(world.act("npc_view", subject="警长")["perspective"]) is not informed


def test_knowledge_is_not_a_public_fact_and_conflicting_slots_rejected():
    belief = fact("首领", "镇长", kind="人物", subject="医生", view="判断", quote=LIE)
    truth = fact("首领", "警长", kind="组织", subject="结社", quote=LIE)
    doctor = item("人物", "医生", LIE, facts=[belief, truth])
    compiled = assemble(doctor)
    counts = compiled["card"]["world"]
    assert counts["facts"] == counts["perspectives"] == 1 and counts["reviews"] == 0
    assert "镇长" not in str(compiled["card"])
    state = book.initialize(compiled)
    world = play(state)
    view = world.act("npc_view", subject="医生")
    assert view["perspective"][0]["value"] == "镇长" and "警长" not in str(view)
    assert not world.act("npc_view", subject="警长")["perspective"]
    assert not world_memory.projection(state, False)
    conflict = item("真相", "首领", LIE, facts=[dict(truth, value="镇长")])
    trial = book.trial(assemble(doctor, conflict), [{}])
    assert trial["blockers"] and not trial["initial"]


def test_unconditional_timer_cannot_bypass_an_unmodelled_exception():
    risk = fire()
    risk.plan.cancel = []
    world = play(book.initialize(assemble(risk, brigade())))
    result = world.act("advance_time", minutes=4320, start="")
    assert result["stopped"] and result["minute"] == 120
    issue, = world.act("prep_review", offset=0)["items"]
    assert issue["due"] and "取消条件" in issue["reason"]
    assert not result.get("timeline")
    world.act("resolve_prep_review", ref=issue["ref"], action="cancel", reason="已排险")
    resumed = play(world.private).act("advance_time", minutes=120, start="")
    assert resumed["minute"] == 240 and not resumed.get("timeline")


def test_review_reminder_stops_and_can_be_replaced_or_resolved():
    legacy = event("失火", FIRE, 120, cancel="排险")
    compiled = assemble(legacy, brigade(), item("人物", "医生", LIE))
    initial = book.initialize(compiled)
    world = play(deepcopy(initial))
    review = world.act("prep_review", offset=0)
    assert review["total"] == 2 and review["items"][0]["name"] == "失火"
    ref = review["items"][0]["ref"]
    assert "error" in world.act("resolve_prep_review", ref=ref, action="planned", reason="尚未安排")
    assert "error" in world.act("resolve_prep_review", ref=ref, action="resolve", reason="提前")
    result = world.act("advance_time", minutes=4320, start="00:00")
    assert result["minute"] == 120 and result["stopped"] and result["prepReview"]["items"][0]["due"]
    restored = play(world.private)
    assert restored.act("advance_time", minutes=400, start="")["minute"] == 120
    assert (
        restored.act("finish_event", ref=ref, action="resolve", result="起火")["status"]
        == "resolved"
    )
    assert "error" in restored.act("resolve_prep_review", ref=ref, action="resolve", reason="重复")
    assert play(restored.private).act("advance_time", minutes=400, start="")["minute"] == 130
    cancelled = play(deepcopy(initial))
    cancelled.act("resolve_prep_review", ref=ref, action="cancel", reason="已排险")
    assert cancelled.act("advance_time", minutes=4320, start="")["minute"] == 4320
    converted = play(initial)
    args = fire().plan.model_dump(exclude={"quote"})
    converted.act(
        "plan_event", ref="new", title="失火", after=180, public=False, replace=False, **args
    )
    assert (
        converted.act("resolve_prep_review", ref=ref, action="planned", reason="迁移")["status"]
        == "planned"
    )
    assert converted.act("advance_time", minutes=4320, start="")["minute"] == 180


def test_random_table_roundtrip_and_unsupported_tables():
    compiled = assemble(item("随机表", "天气", TABLE))
    assert compiled["card"]["world"]["tables"] == 1
    table = next(e for e in compiled["entries"] if e["kind"] == "随机表")
    result = random_tables.host_draw([dict(table, index=2)], {}, 2, 1)
    assert result["result"] in ("下雨", "起雾")
    with pytest.raises(ValueError):
        assemble(item("随机表", "天气", "旅馆"))
    unverified = item("随机表", "天气", TABLE)
    unverified.text = TABLE.replace("下雨", "下雪")
    with pytest.raises(ValueError):
        assemble(unverified)


def test_evidence_rule_validation_and_no_implicit_period():
    invalid = [
        event("失火", FIRE, 120, plan=dict(quote="不存在")),
        event("失火", FIRE, 120, plan=dict(quote=FIRE), basis="推断"),
        event(
            "失火", FIRE, 120, plan=dict(quote=FIRE, effects=[fact("火情", "起火", op="不等于")])
        ),
        event("失火", FIRE, 120, plan=dict(quote=FIRE, needs=[fact("火情", "起火", view="判断")])),
        event("失火", FIRE, 120, repeat="可重复", plan=dict(quote=FIRE)),
        item("场景", "客房", "旅馆", facts=[fact("排险", "已完成", quote="不存在")]),
    ]
    for note in invalid:
        with pytest.raises(ValueError):
            assemble(note)
    with pytest.raises(ValueError):
        assemble(start_date="1928-03-01 00:00", start_quote="不存在")
    daily = event(
        "提醒", FIRE, 60, repeat="可重复", plan=dict(quote=FIRE, repeat="每天", interrupt=False)
    )
    world = play(book.initialize(assemble(daily)))
    assert len(world.act("advance_time", minutes=4320, start="")["timeline"]) == 3
    monthly = event("月度", FIRE, 60, repeat="可重复", plan=dict(quote=FIRE, repeat="每月"))
    assert assemble(monthly)["card"]["world"]["reviews"] == 1


def test_revision_preserves_resolved_events_and_actor_facts():
    doctor = item(
        "人物",
        "医生",
        LIE,
        facts=[fact("首领", "镇长", kind="人物", subject="医生", view="判断", quote=LIE)],
    )
    previous = assemble(doctor, fire())
    before = {e["id"]: e for e in previous["entries"]}
    state = book.initialize(previous)
    world = play(state)
    world.act(
        "record_world",
        kind="人物",
        subject="医生",
        view="判断",
        slot="首领",
        value="警长",
        basis="纠正认知",
    )
    world.act("advance_time", minutes=120, start="")
    current = assemble(doctor, fire(), brigade())
    prep_world.initialize(current, state, {}, before)
    prep_world.initialize(current, state, {}, before)
    assert len(state["world"]["plans"]) == 2
    assert play(state).act("npc_view", subject="医生")["perspective"][0]["value"] == "警长"
    advanced = play(state).act("advance_time", minutes=80, start="")
    assert advanced["minute"] == 130 and len(advanced["timeline"]) == 2


def test_update_converts_old_unplayed_reminder_without_resetting_the_clock():
    first = assemble(event("失火", FIRE, 120))
    second = assemble(fire(), brigade())
    before = {row["id"]: row for row in first["entries"]}
    after = {row["id"]: row for row in second["entries"]}
    original = book.initialize(first)
    original["world"].pop("prepReview")  # existing checkpoint from the prior schema
    state = deepcopy(original)
    play(state).act("advance_time", minutes=90, start="")
    prep_progress.upgrade_pending(state, before, after)
    prep_world.initialize(second, state, {}, before)
    result = play(state).act("advance_time", minutes=4320, start="")
    assert result["stopped"] == "失火" and result["minute"] == 120
    assert not result["records"] and not result.get("prepReview")
    legacy = play(original)
    assert legacy.act("advance_time", minutes=4320, start="")["minute"] == 120
    prep_progress.upgrade_pending(original, before, after)
    assert original["world"]["records"]
    assert legacy.act("prep_review", offset=0)["items"][0]["due"]


def test_many_private_reviews_keep_pagination_and_time_guards():
    compiled = assemble(*[event("日程" + str(i), FIRE, 30 - i) for i in range(30)])
    state = book.initialize(compiled)
    world = play(state)
    assert len(world.status()["records"]) == 24
    assert len(world.status()["prepReview"]["items"]) == 3
    page = world.act("prep_review", offset=0)
    assert page["total"] == 30 and page["next"] == 8
    assert world.act("prep_review", offset=8)["items"][0]["at"] == 9
    assert "error" in world.act("prep_review", offset=-1)
    assert world.act("advance_time", minutes=60, start="")["minute"] == 1
    ref = page["items"][0]["ref"]
    assert ref not in world.records
    assert "error" in world.act("finish_event", ref=ref, action="resolve", result="非提醒")
    assert (
        world.act("resolve_prep_review", ref=ref, action="cancel", reason="条件未满足")["status"]
        == "cancelled"
    )
    assert play(state).act("advance_time", minutes=60, start="")["minute"] == 2
