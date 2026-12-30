import json
import pytest
from backend.services.host_world import World
from backend.services import world_memory
from backend.tests.test_table_data import client as client, save
from backend.tests.test_table_host import game as game
from backend.tests.test_desk_mcp import desk as desk


def world():
    return World({}, {"time": "1925-10-17 20:00"}, {"clues": []}, 1, "")


def rule(subject, slot, value, view="事实", kind="人物", op="等于"):
    return dict(kind=kind, subject=subject, view=view, slot=slot, value=value, op=op)


def plan(ref, title, after, **kwargs):
    return dict(
        dict(
            ref=ref,
            title=title,
            after=after,
            delay=0,
            repeat="一次",
            needs=[],
            cancel=[],
            effects=[],
            anyOf=False,
            place="",
            npc="",
            interrupt=False,
            public=False,
            replace=False,
        ),
        **kwargs,
    )


def add(w, *args, **kw):
    result = w.act("plan_event", **plan(*args, **kw))
    assert "error" not in result, result


def done(name):
    return rule(name, "状态", "已完成", kind="事件")


@pytest.mark.parametrize(
    "arrived,notified,alarm,search",
    [(True, False, False, False), (False, False, True, True), (False, True, True, False)],
)
def test_doctor(arrived, notified, alarm, search):
    w = world()
    add(w, "lost", "医生失踪", 0, effects=[rule("医生", "处境", "失踪")])
    add(
        w,
        "rescue",
        "获救",
        660,
        effects=[rule("医生", "处境", "安全")] + ([rule("医生", "到岗", "是")] if arrived else []),
    )
    add(
        w,
        "absent",
        "医院发现未到岗",
        720,
        needs=[done("医生失踪")],
        cancel=[rule("医生", "到岗", "是")],
        effects=[rule("护士", "医生", "失联", "已知")],
    )
    add(
        w,
        "alarm",
        "护士报警",
        840,
        needs=[rule("护士", "医生", "失联", "已知")],
        effects=[rule("警长", "医生", "失联", "已知")],
    )
    if notified:
        add(w, "notice", "通报警方", 900, effects=[rule("警长", "医生", "安全", "已知")])
    add(
        w,
        "search",
        "警方搜查",
        1080,
        needs=[done("护士报警")],
        cancel=[rule("警长", "医生", "安全", "已知")],
    )
    w.act("advance_time", minutes=1200, start="")
    assert (w.status("alarm")["status"] == "resolved") == alarm
    assert (w.status("search")["status"] == "resolved") == search
    assert world_memory.value(w, "人物", "医生", "事实", "处境") == "安全"


def test_interrupt():
    w = world()
    add(
        w,
        "fire",
        "旅馆失火",
        360,
        interrupt=True,
        effects=[rule("旅馆", "建筑", "部分烧毁", kind="地点")],
    )
    add(w, "news", "报纸发行", 1500, public=True)
    result = w.act("advance_time", minutes=4320, start="")
    assert result["time"] == "1925-10-18 02:00" and result["stopped"] == "旅馆失火"
    assert w.status("news")["status"] == "scheduled"
    assert "error" in w.act("advance_time", minutes=4320, start="")
    later = World(w.private, {}, {"clues": []}, 2, "")
    later.act("advance_time", minutes=1200, start="")
    assert [r["ref"] for r in later.world["timeline"]] == ["fire", "news"]


def test_conditional_delay_and_non_repeating_cycle():
    w = world()
    add(w, "leave", "助手离镇", -1, needs=[rule("医生", "生死", "死亡")], delay=1440)
    add(w, "loop", "无因循环", -1, needs=[done("无因循环")])
    w.act(
        "record_world",
        kind="人物",
        subject="医生",
        slot="生死",
        value="死亡",
        view="事实",
        basis="验尸",
    )
    assert w.status("leave")["at"] == 1440
    w.act("advance_time", minutes=1440, start="")
    assert w.status("leave")["status"] == "resolved"
    assert w.status("loop")["status"] == "waiting"


def test_atomic_and_invalid():
    w = world()
    add(w, "fire", "失火", 0, effects=[rule("仓库", "建筑", "烧毁", kind="地点")])
    add(
        w,
        "bad",
        "错误复原",
        20,
        effects=[rule("医生", "状态", "离开"), rule("仓库", "建筑", "完好", kind="地点")],
    )
    result = w.act("advance_time", minutes=100, start="")
    assert (
        result["stopped"]
        and w.now == 20
        and not world_memory.value(w, "人物", "医生", "事实", "状态")
    )
    original = json.dumps(w.private)
    for malformed in ([{}], None, [rule("医生", "关系", "危险", op="任意")]):
        assert "error" in w.act("plan_event", **plan("x", "无效", 2, needs=malformed))
    assert json.dumps(w.private) == original


def test_months():
    w = World({}, {"time": "1928-01-31 08:00"}, {"clues": []}, 1, "")
    add(w, "market", "集市", 0, repeat="每月")
    w.act("advance_time", minutes=60 * 1440, start="")
    assert [r["at"] for r in w.world["timeline"]] == [0, 29 * 1440, 60 * 1440]


def test_mcp(desk):
    from backend.services.host_mcp import pairs
    from backend import config
    from backend.models import AuthSession
    from datetime import datetime

    client, pair, call = desk
    assert "error" in call("table", action="schema", arguments={})
    with config.SessionLocal() as db:
        db.add(
            AuthSession(
                id="desk", user_id="one", refresh_token_hash="test", expires_at=datetime(2099, 1, 1)
            )
        )
        db.commit()
    pairs[pair].user.session_id = "desk"
    schema = call("table", action="schema", arguments={})
    assert {
        "plan_event",
        "set_calendar",
        "record_world",
        "npc_view",
        "advance_time",
    } <= schema.keys(), schema
    game = client.get("/table/library").json()["sessions"][0]
    game["hostManual"] = True
    assert save(client, 2, "sessions", "s", game).is_success
    head = dict(branch="s", revision=3)
    first = call("table", action="world", arguments=head)
    head["generation"] = first["generation"]
    for i, (name, args) in enumerate(
        [
            ("set_calendar", dict(date="1925-10-17 20:00")),
            ("plan_event", plan("fire", "旅馆失火", 360, interrupt=True)),
            ("advance_time", dict(minutes=4320, start="")),
        ]
    ):
        request = dict(
            action="world", request="step" + str(i), arguments=dict(head, action=name, args=args)
        )
        result = call("table", **request)
        assert result == call("table", **request)
        assert result["revision"] == head["revision"] + 1, result
        head["revision"] += 1
    assert result["stopped"] == "旅馆失火" and result["time"] == "1925-10-18 02:00"


def test_calendar_month_public_and_recheck():
    from backend.services.world_calendar import calendar_month

    w = world()
    add(w, "work", "坐诊", 0, repeat="工作日", public=True)
    add(w, "secret", "集会", 1, repeat="每天")
    assert w.status("work")["at"] == 2880
    projection = calendar_month(w, "1925-10", False)
    assert "集会" not in str(projection) and "ref" not in str(projection)
    assert len(projection["agenda"]) == 10
    from datetime import date

    weekdays = sum(date(1925, 11, d).weekday() < 5 for d in range(1, 31))
    assert len(w.act("calendar_month", month="1925-11")["agenda"]) == 30 + weekdays
    assert w.act("advance_until", date="1925-10-20 09:00")["minute"] == 3660


def test_recheck_conflicting_moves_and_dead_npc():
    w = world()
    w.private["npcs"] = {"doc": dict(name="医生", hp=6)}
    add(w, "work", "开诊", 30, place="医院", npc="医生")
    assert "error" in w.act("plan_event", **plan("meet", "集会", 30, npc="医生", place="教堂"))
    w.act(
        "record_world",
        **{k: v for k, v in rule("医生", "生死", "死亡").items() if k != "op"},
        basis="确认",
    )
    assert w.act("advance_time", minutes=60, start="")["stopped"]
    assert w.status("work")["status"] == "blocked"
    assert "location" not in w.private["npcs"]["doc"]


def test_same_minute_dependency_and_inventory():
    w = world()
    w.state.update(actors=[dict(name="安娜", items=["子弹", "子弹"])])
    w.reply.update(inventory=[dict(item="子弹", action="remove")])
    world_memory.observe(w)
    add(w, "a", "后果", 20, needs=[done("触发")])
    add(w, "z", "触发", 20, needs=[rule("子弹", "数量", "1", kind="物品", op="至少")])
    w.act("advance_time", minutes=20, start="")
    assert [r["ref"] for r in w.world["timeline"]] == ["z", "a"]


def test_malformed_date_and_overflow_rollback():
    w = World({}, {"time": "9999-12-31 23:00"}, {"clues": []}, 1, "")
    assert "error" in w.act("advance_time", minutes=100, start="")
    assert w.now == 0 and "time" not in w.reply
    assert "error" in w.act("calendar_month", month="9999-12")


def test_host_mcp_world_roundtrip(game):
    from concurrent.futures import ThreadPoolExecutor
    from backend.routers.table_host import WORLD_TOOLS, DND_TOOLS

    client, post, event, _ = game
    pair = client.post("/table/host/pair", json={"branch": "s"}).json()

    def call(tool, **args):
        res = client.post(
            "/api/table/host/mcp",
            headers={
                "Authorization": "Bearer " + pair["token"],
                "Accept": "application/json, text/event-stream",
            },
            json=dict(
                jsonrpc="2.0",
                id=1,
                method="tools/call",
                params=dict(name="arkham_" + tool, arguments=args),
            ),
        )
        return json.loads(res.json()["result"]["content"][0]["text"])

    assert post("start", mcp_pair=pair["id"]).is_success
    with ThreadPoolExecutor(1) as pool:
        try:
            for i, text in enumerate(["在旅馆休息三天", "我去找威廉医生"]):
                event(text)
                pending = pool.submit(post, "turn")
                job = call("wait", seconds=5)
                assert (
                    WORLD_TOOLS.keys() <= set(job["available"])
                    and WORLD_TOOLS.keys() <= {s["name"] for s in call("wait", turn=job["turn"], catalog="full")["tools"]}
                    and WORLD_TOOLS.keys() <= DND_TOOLS.keys()
                )

                def act(name, **args):
                    return call("action", turn=job["turn"], name=name, request=name, arguments=args)

                if not i:
                    assert act("set_calendar", date="1925-10-17 21:35")["minute"] == 0
                    act(
                        "record_world",
                        kind="人物",
                        subject="威廉医生",
                        view="判断",
                        slot="首领",
                        value="镇长",
                        basis="教堂来信",
                        sender="",
                        correction="",
                        public=False,
                    )
                    act("plan_event", **plan("fire", "旅馆失火", 265, interrupt=True))
                    outcome = act("advance_time", minutes=4320, start="")
                    assert outcome["stopped"] == "旅馆失火" and outcome["minute"] == 265
                    assert act("advance_time", minutes=4320, start="") == outcome
                    narration = "凌晨两点，浓烟正从门缝涌入。"
                else:
                    assert job["context"]["world"]["minute"] == 265
                    assert job["context"]["memories"][0]["value"] == "镇长"
                    assert act("npc_view", subject="威廉医生")["perspective"][0]["value"] == "镇长"
                    assert act("world_status", ref="fire")["status"] == "resolved"
                    narration = "医生向你点了点头。"
                call("finish", turn=job["turn"], narration=narration, dialogue=[], memo="")
                reply = pending.result(5).json()
                event.accept(reply)
            assert "教堂来信" not in client.get("/table/library").text
        finally:
            post("stop")
