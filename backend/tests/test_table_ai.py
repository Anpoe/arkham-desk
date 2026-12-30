import asyncio
import json

import pytest
from fastapi import HTTPException

from backend.routers import table as t


def request(mode="solo", action="play"):
    return t.Action.model_validate(
        dict(
            module=dict(
                id="m",
                title="city",
                system="coc",
                entries=[dict(name="killer", kind="人物", text="SECRET", secret=True)],
            ),
            prompts={},
            action=action,
            input="act",
            session=dict(
                mode=mode,
                turns=[
                    dict(role="assistant", privateTo="a", text="LETTER"),
                    dict(role="assistant", privateTo="b", text="HIDDEN"),
                ],
                state=dict(
                    scene="here",
                    time="now",
                    known=[],
                    goals=[],
                    actors=[
                        dict(id=id, name=id, stats={"HP": 5}, items=[], memory=id + "-secret")
                        for id in ["pc", "a", "b"]
                    ],
                ),
            ),
        )
    )


def test_campaign_scan_requires_real_positions_and_names(monkeypatch):
    async def mock_ask(r, task, data, schema):
        return t.decode_stage(schema, json.dumps({"chapters": [
            dict(start=8, name="海港", summary="雨夜", entities=[
                dict(kind="人物", name="琳", aliases=["医生", "船长"]), dict(kind="人物", name="王")]),
            dict(start=99, name="虚构", summary="无")]}))

    monkeypatch.setattr(t, "ask", mock_ask)
    req = t.ParseRequest(module=request().module, prompts={}, text="【位置8】海港 琳医生")
    result = asyncio.run(t.campaign_scan(req))
    assert [c.start for c in result.chapters] == [8]
    assert result.chapters[0].entities == [t.EntityName(kind="人物", name="琳", aliases=["医生"])]


def test_campaign_memory_separates_progress_from_source(monkeypatch):
    async def mock_ask(r, task, data, schema):
        assert data["context"] == "救下证人"
        if schema is t.CampaignAdvice:
            assert data["source"] == "下一章"
            return schema(advice="证人可以提供线索")
        assert data["session"] == "存档记录"
        return schema(log="获得照片", advice="检查照片")

    monkeypatch.setattr(t, "ask", mock_ask)
    req = t.ParseRequest(module=request().module, prompts={}, text="存档记录", campaign="救下证人")
    assert asyncio.run(t.campaign_recap(req)).log == "获得照片"
    req.text = "下一章"
    assert asyncio.run(t.campaign_advice(req)).model_dump() == {"advice": "证人可以提供线索"}


def test_visibility():
    r = request("party", "companion")
    content = json.dumps(t.context(r, r.session.state.actors[1]))
    assert "LETTER" in content and "a-secret" in content
    assert all(x not in content for x in ["SECRET", "HIDDEN", "b-secret", "pc-secret"])
    assert "SECRET" not in json.dumps(t.context(request(action="query")))


def test_play(monkeypatch):
    async def ask(r, task, data, schema):
        if schema is t.Audit:
            return t.Audit(safe=True)
        if schema is t.Reply:
            assert data == {"brief": "hit"}
            return t.Reply(text="hit")
        if "roll" not in data:
            return t.Outcome(check=t.Check(actorId="pc", skill="侦查", target=60))
        return t.Outcome(brief="hit", changes=[t.Change(actorId="pc", delta={"HP": -10})])

    monkeypatch.setattr(t, "ask", ask)
    monkeypatch.setattr(t.secrets, "randbelow", lambda n: 9)
    r = request()
    result = asyncio.run(t.act(r))
    assert "极难成功" in result.turns[0].text
    assert r.session.state.actors[0].stats["HP"] == 5
    assert result.state.actors[0].stats["HP"] == 0
    assert "成功" in t.roll(
        "dnd",
        r.session.state.actors[0],
        t.Check(actorId="pc", skill="search", target=12, modifier=2),
    )


def test_query_no_mutation(monkeypatch):
    async def ask(*args):
        return t.Reply(text="test")

    monkeypatch.setattr(t, "ask", ask)
    for mode in ("assist", "solo"):
        r = request(mode, "query")
        result = asyncio.run(t.act(r))
        assert result.state == r.session.state
        assert result.turns[0].privateTo == "player"


def test_unconfigured(monkeypatch):
    monkeypatch.delenv("GRIMOIRE_AI_MODEL", raising=False)
    with pytest.raises(HTTPException) as e:
        asyncio.run(t.act(request()))
    assert e.value.status_code == 503


def test_parse_transport(monkeypatch):
    monkeypatch.setenv("GRIMOIRE_AI_MODEL", "sample")
    monkeypatch.setenv("GRIMOIRE_AI_BASE_URL", "https://ai.invalid/v1/")

    def handle(req):
        assert req.url.path == "/v1/chat/completions"
        body = json.loads(req.content)
        assert "style" not in body["messages"][0]["content"]
        assert t.PREP_GUIDE + t.EXTRACTION + t.BASELINE_OUTPUT in body["messages"][0]["content"]
        from backend.services.prep_quality import WRITING
        assert WRITING not in body["messages"][0]["content"]
        content = json.dumps(
            {
                "entries": [
                    dict(name="keeper", kind="人物", text="note", page=1),
                    dict(name="cellar", kind="地点", text="note", page=8),
                ]
            }
        )
        return t.httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    client = t.httpx.AsyncClient
    monkeypatch.setattr(
        t.httpx, "AsyncClient", lambda **kw: client(transport=t.httpx.MockTransport(handle), **kw)
    )
    result = asyncio.run(
        t.parse(
            t.ParseRequest(
                module=request().module, text="【第1页】keeper", prompts={"style": "test"}
            )
        )
    )
    assert result.entries[0].secret and result.entries[0].page == 1
    assert result.entries[1].page is None


def test_private_summary():
    r = request("party")
    t.update(r.session.state, t.Outcome(summary="hidden-plot"))
    assert t.context(r)["summary"] == "hidden-plot"
    assert "hidden-plot" not in t.encode(t.context(r, r.session.state.actors[1]))
    r.action = "query"
    for mode in ("solo", "assist"):
        r.session.mode = mode
        assert "hidden-plot" not in t.encode(t.context(r))


def test_module_budget():
    r = request()
    r.module.entries.extend(t.Entry(kind="地点", name=str(i), text="无关" * 400) for i in range(80))
    r.module.entries.append(t.Entry(kind="人物", name="侦探", text="相关"))
    r.module.entries.append(t.Entry(kind="真相", name="真相", text="关键"))
    r.input = "询问侦探"
    module = t.context(r)["module"]
    assert module["partial"]
    assert len(t.encode(module["entries"])) <= 16001
    assert {"真相", "侦探"} <= {e["name"] for e in module["entries"]}


def test_sheet_visibility():
    r = request("party")
    r.sheets = {a.id: {"data": {"test": a.id}} for a in r.session.state.actors}
    assert set(t.context(r)["角色卡"]) == {"pc", "a", "b"}
    assert set(t.context(r, r.session.state.actors[1])["角色卡"]) == {"a"}
    r.action = "query"
    assert set(t.context(r)["角色卡"]) == {"pc"}


def test_character_fill_only_blank(monkeypatch):
    from types import SimpleNamespace
    from backend.routers.characters import core

    monkeypatch.setattr(core, "_schema_for", lambda *_: SimpleNamespace(name="COC"))
    monkeypatch.setattr(core, "_validated_document", lambda _: {
        "fields": {"age": {"type": "number"}, "traits": {"type": "text"},
                   "gear": {"type": "list"}, "photo": {"type": "image"}}
    })

    async def answer(req, task, data, schema):
        assert set(data["待填写"]) == {"traits"}
        return schema(fields={"age": 42, "traits": "谨慎", "photo": "x", "unknown": "x"})

    monkeypatch.setattr(t, "ask", answer)
    draft = t.SheetDraft(schema_ref="coc", data={"age": 0, "traits": " ", "gear": [{"name": "包"}]})
    result = asyncio.run(t.character_draft(draft, SimpleNamespace(id="me"), None))
    assert result["data"] == {"traits": "谨慎"}

def test_disclosure_boundaries(monkeypatch):
    r = request("party")
    r.prompts = {"信息披露": "硬核", "自定义补充": "SECRET"}
    r.session.state.summary = "SECRET"
    r.session.state.npcMemory = {"老板": "SECRET"}

    async def answer(req, task, data, schema):
        if schema is t.Audit:
            return t.Audit(safe=True)
        if schema is t.Outcome:
            assert t.DISCLOSURE["硬核"] in task and data["npcMemory"]["老板"] == "SECRET"
            return t.Outcome(
                brief="老板说他离开了", text="SECRET", witnesses=["a"],
                npcMemory={"老板": "SECRET2"},
                known=[t.Entry(name="离开", kind="证词", text="老板说他离开了", disclosure="SECRET")],
            )
        assert "SECRET" not in json.dumps(data)
        if task == t.NARRATE:
            assert not req.module.entries and not req.prompts
            return t.Reply(text="TESTIMONY")
        assert data["self"]["id"] == "a"
        return t.Reply(text="RESPONSE")

    monkeypatch.setattr(t, "ask", answer)
    result = asyncio.run(t.act(r))
    assert result.state.npcMemory == {"老板": "SECRET2"}
    assert result.state.known[0].disclosure is None
    r.session.turns.extend(result.turns)
    r.session.state = result.state
    r.action = "query"
    assert "SECRET" not in json.dumps(t.context(r))
    assert "TESTIMONY" in json.dumps(t.context(r, result.state.actors[1]))
    assert "TESTIMONY" not in json.dumps(t.context(r, result.state.actors[2]))


def test_failed_roll_cannot_publish_unfiltered_text(monkeypatch):
    async def answer(req, task, data, schema):
        if "roll" not in data:
            return t.Outcome(check=t.Check(actorId="pc", skill="侦查", target=40))
        assert "失败" in data["roll"]
        return t.Outcome(text="SECRET")

    monkeypatch.setattr(t, "ask", answer)
    monkeypatch.setattr(t.secrets, "randbelow", lambda n: 79)
    with pytest.raises(HTTPException, match="公开信息"):
        asyncio.run(t.act(request()))


def test_routine_skips_narration(monkeypatch):
    async def answer(req, task, data, schema):
        if schema is t.Audit:
            return t.Audit(safe=True)
        assert schema is t.Outcome
        return t.Outcome(routine=True, text="雨还在下。")

    monkeypatch.setattr(t, "ask", answer)
    assert asyncio.run(t.act(request())).turns[0].text == "雨还在下。"

@pytest.mark.parametrize("grade,allowed", [("失败", False), ("成功", False), ("困难成功", True), ("极难成功", True)])
def test_gate_limit(monkeypatch, grade, allowed):
    r = request()
    entry = r.module.entries[0]
    entry.disclosure = "[困难成功]检查地板→弧形划痕"
    key = entry.id + ":0"
    state = r.session.state
    data = t.context(r) | {"roll": "侦查 · " + grade}

    async def answer(req, task, data, schema):
        return t.Audit(safe=True)

    monkeypatch.setattr(t, "ask", answer)
    action = t.review_turn(r, data, state, t.Outcome(text="弧形划痕", reveal=[key]))
    if allowed:
        asyncio.run(action)
        assert key in state.unlocked
    else:
        with pytest.raises(HTTPException, match="未解锁"):
            asyncio.run(action)
        assert not state.unlocked


def test_corrected_narration_and_sharing(monkeypatch):
    r = request()
    state = r.session.state
    note = t.Entry(name="柜子", kind="观察事实", text="旧木柜")
    o = t.Outcome(text="SECRET", known=[note])

    async def answer(req, task, data, schema):
        return t.Audit(safe=data["draft"]["text"] == "房间很暗", correction="房间很暗")

    monkeypatch.setattr(t, "ask", answer)
    asyncio.run(t.review_turn(r, t.context(r), state, o))
    assert o.text == "房间很暗" and not o.known
    state.known = [note]
    t.track(r, state, t.Outcome(known=[note]), ["a"])
    assert not t.context(r, state.actors[2])["learned"]
    t.track(r, state, t.Outcome(share=["柜子"]), ["b"])
    note.text = "隐藏机关"
    assert t.context(r, state.actors[2])["learned"][0]["text"] == "旧木柜"


def test_second_turn_with_private_mind():
    r = request()
    r.session.state.minds["老板"] = t.Mind(lies=["SECRET-LIE"])
    assert "SECRET-LIE" in t.encode(t.context(r))
    r.action = "query"
    assert "SECRET-LIE" not in t.encode(t.context(r))


def test_push_requires_method_and_consumes_chance(monkeypatch):
    r = request()
    state = r.session.state
    actor = state.actors[0]
    check = t.Check(actorId=actor.id, skill="侦查", target=60, objective="检查柜子",
                    method="目视", canPush=True, risk="发出噪音")
    monkeypatch.setattr(t.secrets, "randbelow", lambda n: 79)
    data = {}
    result, notice = t.resolve_check(r, state, actor, check, data)
    assert "失败" in result and "噪音" in notice
    r.input = "再侦查一次"
    assert len(asyncio.run(t.act(r)).turns) == 1
    r.input = "孤注一掷：目视"
    assert t.resolve_check(r, state, actor, check, data)[0] is None
    r.input = "孤注一掷：拆柜门"
    check.method = "拆柜门"
    check.target = 90
    assert "失败" in t.resolve_check(r, state, actor, check, data)[0]
    assert data == {"pushed": True, "risk": "发出噪音"}
    assert t.resolve_check(r, state, actor, check, data)[0] is None


def test_recall_keeps_relevant_and_recent():
    rows = ["灯塔证据"] + ["旧事" * 20] * 500 + ["刚刚发生"]
    selected = t.recall(rows, "调查灯塔", 500)
    assert selected[0] == rows[0] and selected[-1] == rows[-1]
    assert len(t.encode(selected)) < 510


def test_second_review_fails_closed(monkeypatch):
    async def unsafe(*args):
        return t.Audit(safe=False, correction="格外引人注目的柜子")
    monkeypatch.setattr(t, "ask", unsafe)
    r = request()
    with pytest.raises(HTTPException, match="修正内容"):
        asyncio.run(t.review_turn(r, t.context(r), r.session.state, t.Outcome(text="SECRET")))


def test_old_memory_respects_witnesses_and_theories():
    r = request()
    r.input = "灯塔证据？"
    r.session.turns = [t.Turn(role="assistant", text="灯塔证据在旧报纸上", witnesses=["a"])]
    r.session.turns.extend(t.Turn(role="assistant", text="风很大") for _ in range(100))
    r.session.state.known.append(t.Entry(kind="推测", name="灯塔", text="猜测"))
    assert t.context(r)["unverified"] == ["灯塔"]
    assert "旧报纸" in t.encode(t.context(r, r.session.state.actors[1]))
    assert "旧报纸" not in t.encode(t.context(r, r.session.state.actors[2]))


def test_no_hidden_details_in_push_notice(monkeypatch):
    r = request()
    state = r.session.state
    check = t.Check(actorId="pc", skill="侦查", target=60, objective="窗户",
                    canPush=True, risk="惊动藏在暗处的怪物")
    monkeypatch.setattr(t.secrets, "randbelow", lambda n: 79)
    _, notice = t.resolve_check(r, state, state.actors[0], check, {})
    assert "怪物" not in notice and "耽误时间" in notice
    r.input = "孤注一掷：再打一次"
    check.skill = "格斗"
    assert t.resolve_check(r, state, state.actors[0], check, {})[0] is None


def test_stream_parse_recovers_pages_and_reuses_reply(monkeypatch, tmp_path):
    monkeypatch.setattr(t.env, "DATA_PATH", str(tmp_path))
    monkeypatch.setenv("GRIMOIRE_AI_MODEL", "test")
    monkeypatch.setenv("GRIMOIRE_AI_BASE_URL", "https://ai.invalid/v1")
    calls = []

    def handle(req):
        calls.append(json.loads(req.content))
        content = json.dumps({"entries": [
            dict(name="房间", kind="地点", text="线索", page="【第4页】"),
            dict(name="遗漏", kind="线索"),
        ]})
        chunks = [json.dumps({"choices": [{"delta": {"content": part}}]})
                  for part in (content[:20], content[20:])]
        return t.httpx.Response(200, headers={"Content-Type": "text/event-stream"},
                                text="".join("data: " + x + "\n\n" for x in chunks + ["[DONE]"]))

    client = t.httpx.AsyncClient
    monkeypatch.setattr(t.httpx, "AsyncClient", lambda **kw: client(transport=t.httpx.MockTransport(handle), **kw))
    req = t.ParseRequest(module=request().module, text="【第4页】正文", prompts={})
    result = asyncio.run(t.parse(req))
    assert result.entries[0].page == 4 and result.entries[0].secret
    assert len(result.entries) == 1 and "text" in result.warnings[0]
    assert asyncio.run(t.parse(req)).cached
    assert len(calls) == 1 and calls[0]["stream"]
    req.text += "补充"
    assert not asyncio.run(t.parse(req)).cached
    assert len(calls) == 2


def test_broken_prep_json_reports_location():
    result = t.decode_prep('{"entries":[')
    assert "第 1 行" in result.warnings[0]
    assert result.entries[0].secret and result.entries[0].kind == "待核对"


def test_cached_broken_reply_never_calls_again(monkeypatch, tmp_path):
    monkeypatch.setattr(t.env, "DATA_PATH", str(tmp_path))
    monkeypatch.setenv("GRIMOIRE_AI_MODEL", "sample")
    monkeypatch.setenv("GRIMOIRE_AI_BASE_URL", "https://ai.invalid/v1")
    calls = []

    async def receive(*args):
        calls.append(1)
        return "unstructured paid response", True

    monkeypatch.setattr(t, "receive_prep", receive)
    req = t.ParseRequest(module=request().module, text="原文", prompts={})
    for stage in (t.parse, t.prep_index, t.prep_proof):
        first = asyncio.run(stage(req))
        assert first.warnings and not first.cached
        assert asyncio.run(stage(req)).cached
    assert len(calls) == 3
    r = request()
    r.module.entries = asyncio.run(t.parse(req)).entries
    assert "unstructured" not in t.encode(t.module_context(r))


def test_partial_fields_and_punctuation():
    result = t.decode_prep('说明 {"entries"：[{"kind":"人物"，"name":"甲","text":"甲，乙：",'
                           '"links":[{"to":"乙"},{"label":"缺失"}],"tags":"甲、乙",},]}')
    item = result.entries[0]
    assert item.tags == ["甲", "乙"] and item.text == "甲，乙："
    assert len(item.links) == 1 and item.links[0].to == "乙"


def test_premature_array_closure_does_not_hide_later_notes():
    raw = '{"entries":[{"kind":"人物","name":"甲","text":"一"}]},' \
          '{"kind":"人物","name":"乙","text":"二"}]}'
    result = t.decode_prep(raw)
    assert [e.name for e in result.entries] == ["甲", "乙"]
    assert result.warnings


def test_partial_index_and_proof():
    index = t.decode_stage(t.PrepIndex, '{"entities":[{"kind":"人物","name":"甲"}, {"bad":1}]}')
    assert index.entities[0].name == "甲" and index.warnings
    proof = t.decode_stage(t.Proofread, '{"additions":[{"kind":"规则","name":"甲","quote":"正文"},', True)
    assert proof.additions[0].quote == "正文" and proof.warnings


def test_partial_review(monkeypatch):
    async def answer(*args):
        return t.decode_stage(t.Review, '{"changes":[{"ref":"E1","text":"新","links":[{"to":"X"}]},'
                                        '{"ref":"E1","text":"重复"},{"ref":"N1"}]}')
    monkeypatch.setattr(t, "ask", answer)
    result = asyncio.run(t.review(t.ReviewRequest(module=request().module, prompts={})))
    assert len(result["changes"]) == 1 and result["changes"][0]["text"] == "新"
    assert len(result["warnings"]) == 3


def test_recover_structured_people_and_combined_names():
    result = t.decode_prep(json.dumps({"entries": [
        {"kind": "人物", "name": "甲", "identity": "侦探", "goal": "调查", "links": [{"to": "物品：《日记》"}]},
        {"kind": "物品：《日记》", "text": "一本书"},
    ]}))
    assert "侦探" in result.entries[0].text
    assert result.entries[0].links[0].to == "《日记》"
    assert result.entries[1].kind == "物品"
    assert result.entries[1].name == "《日记》"
    assert not result.warnings


def test_prep_recovery_does_not_guess_missing_fields():
    raw = '{"entries":[{"kind":"地点","name":"甲","text":"房间"},' \
          '{"kind":"人物","name":"缺失"坏数据,{"name":"乙","kind":"人物","text":"住户"}]}'
    result = t.decode_prep(raw)
    assert [e.name for e in result.entries] == ["甲", "乙"]
    assert "恢复" in result.warnings[0]


def test_ambiguous_alias_is_not_merged():
    rows = [t.Entry(name="琼斯", kind="人物", text="证人", links=[t.Relation(to="公寓")])]
    t.canonicalize(rows, [
        t.EntityName(name="甲琼斯", kind="人物", aliases=["琼斯"]),
        t.EntityName(name="乙琼斯", kind="人物", aliases=["琼斯"]),
        t.EntityName(name="海湾公寓", kind="地点", aliases=["公寓"]),
    ])
    assert rows[0].name == "琼斯"
    assert rows[0].links[0].to == "海湾公寓"


def test_proof_requires_page_evidence(monkeypatch):
    async def answer(*args):
        return t.Proofread(additions=[
            t.Supplement(page=1, name="证词", kind="线索", quote="当晚见过他"),
            t.Supplement(page=2, name="错页", kind="线索", quote="当晚见过他"),
            t.Supplement(page=1, name="编造", kind="线索", quote="不在场"),
        ])
    monkeypatch.setattr(t, "ask", answer)
    req = t.ParseRequest(module=request().module, prompts={}, text="【第1页】当晚见 过他【第2页】其他")
    result = asyncio.run(t.prep_proof(req))
    assert [e.name for e in result.additions] == ["证词"]
    assert len(result.warnings) == 2


def test_exposure_proof_has_to_cite_source(monkeypatch):
    async def answer(*args):
        return t.Proofread(additions=[], exposures=[
            t.Exposure(ref=1, quote="门被反锁", disclosure="[直接]检查门→门被反锁"),
            t.Exposure(ref=2, quote="门被反锁", disclosure="[直接]检查门→门被反锁"),
            t.Exposure(ref=1, quote="屋里有鬼", disclosure="[直接]进屋→屋里有鬼"),
        ])
    monkeypatch.setattr(t, "ask", answer)
    req = t.ParseRequest(module=request().module, prompts={}, text="【第1页】门被反锁")
    result = asyncio.run(t.prep_proof(req))
    assert len(result.exposures) == 1
    assert len(result.warnings) == 2

def test_prep_disconnect_before_content_and_partial_stream(caplog):
    import logging
    caplog.set_level(logging.INFO, logger="grimoire.prep")

    class Broken(t.httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"choices":[{"delta":{"content":""}}]}\n\n'
            if with_text:
                yield b'data: {"choices":[{"delta":{"content":"private"}}]}\n\n'
            raise t.httpx.ReadError("interrupted")

    async def run():
        def handle(req):
            return t.httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=Broken())
        async with t.httpx.AsyncClient(transport=t.httpx.MockTransport(handle)) as c:
            return await t.receive_prep(c, "https://ai.invalid", {}, {})

    with_text = False
    with pytest.raises(t.HTTPException) as error:
        asyncio.run(run())
    assert "等待首段正文" in error.value.detail
    with_text = True
    assert asyncio.run(run()) == ("private", True)
    assert "first_text_ms=None" in caplog.text and "private" not in caplog.text

@pytest.mark.parametrize("system", ["coc", "dnd"])
def test_turn_retry_preserves_roll_and_result(monkeypatch, tmp_path, system):
    monkeypatch.setattr(t.env, "DATA_PATH", str(tmp_path))
    r = request()
    r.sessionId = "first"
    r.module.system = system
    rolls = []
    calls = []

    async def ask(r, task, data, schema):
        calls.append(schema)
        if schema is t.Audit:
            return t.Audit(safe=True)
        if schema is t.Reply:
            return t.Reply(text="hit")
        if "roll" not in data:
            return t.Outcome(check=t.Check(actorId="pc", skill="侦查", target=15))
        if len(calls) == 2:
            raise HTTPException(502, "connection lost")
        return t.Outcome(brief="hit", changes=[t.Change(actorId="pc", delta={"HP": -1})])

    monkeypatch.setattr(t, "ask", ask)
    monkeypatch.setattr(t.secrets, "randbelow", lambda n: rolls.append(n) or 8)
    with pytest.raises(HTTPException):
        asyncio.run(t.act(r))
    result = asyncio.run(t.act(r))
    assert result.state.actors[0].stats["HP"] == 4
    count = len(calls)
    assert asyncio.run(t.act(r)) == result
    assert len(calls) == count and len(rolls) == 1
    r.sessionId = "other"
    asyncio.run(t.act(r))
    assert len(rolls) == 2

def test_tool_timeline_and_focused_extraction(monkeypatch):
    async def answer(r, task, data, schema):
        assert data["timeline"] == ["昨天晚上", "昨天凌晨", "今天黎明"]
        assert "时间线由系统自动排列" in task
        return t.Entries(entries=[t.Entry(kind="事件", name="离开", text="出门", when="今天黎明", order=1)])
    monkeypatch.setattr(t, "ask", answer)
    req = t.ParseRequest(module=request().module, prompts={}, focus="world",
                         text="时间线\n昨天晚上\n施法\n昨天凌晨\n返回\n今天黎明\n出门\n正文\n午夜")
    result = asyncio.run(t.parse(req))
    assert result.entries[0].order == 3 and len(result.warnings) == 2
    assert t.timeline_markers("昨夜\n城门关闭") == []
    assert "豁免" in t.extraction_prompt("dnd", "play")
    assert "困难成功" not in t.extraction_prompt("dnd", "play")
    assert "规划图" in t.extraction_prompt("coc", "play")
    assert not t.decode_prep('{"entries":[]}').entries
    assert t.decode_prep('{"entries":[]}', True).interrupted

def test_proof_rejects_extra_secret():
    assert t.supported_gates("[直接]查阅→甲捐了书", "原记录：甲捐了书。", "coc")
    assert not t.supported_gates("[直接]查阅→甲捐了书且已被驱逐", "甲捐了书", "coc")
    assert not t.supported_gates("[困难成功]调查→上锁", "上锁", "dnd")

def test_cited_sources_are_checked_locally_and_not_sent_to_play():
    row = t.Entry(kind="人物", name="甲", text="客人", page=1, quote="从北门进城",
                  pages=[1, 2, 99], sources=[t.SourceRef(quote="登上石阶"), t.SourceRef(page=1, quote="买书")])
    warnings = []
    t.validate_sources(row, t.source_pages("【第1页】从北门\n进城【第2页】登上石阶"), warnings)
    assert row.pages == [1, 2] and row.quote == "从北门进城" and warnings
    assert [(s.page, s.quote) for s in row.sources] == [(1, "从北门进城"), (2, "登上石阶")]
    r = request()
    r.module.entries = [row]
    assert "登上石阶" not in t.encode(t.module_context(r))


def test_long_index_prefers_local_references_and_has_budget():
    req = t.ParseRequest(module=request().module, prompts={}, text="石门后的祭坛")
    req.index = [t.EntityName(kind="地点", name=f"远处{i}") for i in range(1000)]
    req.index.append(t.EntityName(kind="地点", name="城堡祭坛", aliases=["祭坛"]))
    rows = t.relevant_index(req)
    assert rows[0]["name"] == "城堡祭坛" and len(t.encode(rows)) <= 12001
    assert len(req.index) == 1001


def test_tool_registry_filters_by_focus():
    assert "时间线" not in t.TOOLS
    for kind, spec in t.TOOLS.items():
        assert spec["purpose"] in t.extraction_prompt("coc", spec["focus"])
        assert spec["purpose"] not in t.extraction_prompt("coc", "play" if spec["focus"] == "world" else "world")

def test_explicit_focus_and_unique_quote_relocation(monkeypatch):
    async def answer(r, task, data, schema):
        assert "本轮 kind 仅限 线索、场景" in task
        return t.Entries(entries=[
            t.Entry(kind="人物", name="重复", text="另轮输出"),
            t.Entry(kind="线索", name="铃声", text="三响", page=2, quote="警钟响了三次"),
        ])
    monkeypatch.setattr(t, "ask", answer)
    r = t.ParseRequest(module=request().module, prompts={}, focus="play",
                       text="【第1页】警钟响了三次【第2页】天亮")
    result = asyncio.run(t.parse(r))
    assert len(result.entries) == 1 and result.entries[0].page == 1
    assert len(result.warnings) == 2

def test_wrong_focus_is_not_a_completed_stage(monkeypatch):
    async def answer(*args):
        return t.Entries(entries=[t.Entry(kind="人物", name="甲", text="客人")])
    monkeypatch.setattr(t, "ask", answer)
    r = t.ParseRequest(module=request().module, prompts={}, focus="play", text="城门")
    assert not t.entirely_off_topic(r, t.Entries(entries=[]))
    with pytest.raises(t.HTTPException, match="其他分类"):
        asyncio.run(t.parse(r))


def test_proof_targets_require_source_and_skip_existing():
    row = t.Entry(kind="人物", name="旅客", text="抵达",
                  links=[t.Relation(to=target, label="关联") for target in
                         ("人物:旅客", "组织：商会", "组织:商会", "地点:未知", "假分类:城门")])
    assert t.missing_targets([row], "旅客到了城门商会") == [{"kind": "组织", "name": "商会"}]

@pytest.mark.parametrize("stage", ["parse", "prep_proof"])
def test_fact_sources_checked_per_row_and_hidden_from_play(monkeypatch, stage):
    facts = [
        t.Fact(label="住址", text="PRIVATE", quote="住在石塔", related=["塔", "塔"]),
        t.Fact(label="错页", text="2", quote="住在石塔", page=1),
        t.Fact(label="无出处", text="3", quote="失踪"),
        t.Fact(label="歧义", text="4", quote="守卫"),
    ]

    async def ask(*args):
        if stage == "parse":
            return t.Entries(entries=[t.Entry(name="甲", kind="人物", text="守卫", facts=facts)])
        return t.Proofread(additions=[t.Supplement(name="甲", kind="人物", quote="甲是守卫", facts=facts)])

    monkeypatch.setattr(t, "ask", ask)
    req = t.ParseRequest(module=request().module, prompts={}, text="【第1页】甲是守卫【第2页】守卫住在石 塔")
    result = asyncio.run(getattr(t, stage)(req))
    row = (result.entries if stage == "parse" else result.additions)[0]
    assert len(result.warnings) == 3
    assert len(row.facts) == 1 and row.facts[0].page == 2 and row.facts[0].related == ["塔"]
    r = request()
    r.module.entries = [t.Entry(name="甲", kind="人物", text="守卫", facts=row.facts)]
    assert "PRIVATE" not in t.encode(t.context(r))


def test_manual_fact_can_be_saved_without_ai_evidence():
    e = t.Entry(kind="人物", name="甲", text="旅人", facts=[{"label":"手写", "text":"山谷"}])
    assert e.facts[0].quote == ""
    warnings = []
    t.validate_facts(e, t.source_pages("【第1页】山谷"), warnings)
    assert not e.facts and warnings
    assert "facts" in t.extraction_prompt("dnd", "play")


def test_default_section_prompt_collects_prose_without_requiring_fact_records():
    task = t.extraction_prompt("coc")
    assert "人物正文保留口吻" in task and "每个人物正文中的关系" in task
    assert "facts" not in task and "时间线由系统自动排列" in task
    assert "线索、时间线" not in task
    dnd = t.extraction_prompt("dnd")
    assert "豁免" in dnd and "困难成功" not in dnd


def test_dnd_prep_template_enabled():
    tools = t.tools_for("dnd")
    assert set(["怪物", "宝藏与物品", "任务", "派系", "传闻与线索", "随机表"]).issubset(tools)
    assert t.tools_for("coc")["怪物"]["focus"] == "mechanics"
    assert "自建" in t.layout_guide("coc", "all")
    dnd_prompt = t.extraction_prompt("dnd")
    assert "怪物" in dnd_prompt and "宝藏与物品" in dnd_prompt and "随机表" in dnd_prompt
    assert "困难成功" not in dnd_prompt
    assert "陷阱与机关" in dnd_prompt

def test_prep_preserves_suggested_title():
    raw = '{"suggestedTitle":"雨夜","entries":[{"kind":"地点","name":"书房","text":"窗外有雨"}]}'
    assert t.decode_prep(raw).suggestedTitle == "雨夜"


def test_untemplated_npc_preserves_custom_stats_and_story():
    result = t.decode_prep('{"entries":[{"kind":"人物","name":"甲","numbers":{"移动":0,"特殊":"N/A","法术":["吞噬 90%"]},"text":"【背景与性格】\\n住在204室\\nHP：421\\n【理智损失】\\n1D8/5D10"}]}')
    entry = result.entries[0]
    assert entry.text == "【背景与性格】\n住在204室"
    assert entry.numbers == "移动：0\n特殊：N/A\n法术：吞噬 90%\nHP：421\n【理智损失】\n1D8/5D10"
    assert not entry.templateName


@pytest.mark.parametrize("system", ["coc", "dnd"])
def test_first_pass_separate_from_layout_review(monkeypatch, system):
    async def answer(r, task, data, schema):
        assert task.startswith(t.extraction_prompt(system))
        assert "templateName" not in task and "numbers" not in task
        assert "standalone" not in data["index"][0]
        return t.Entries(entries=[])
    monkeypatch.setattr(t, "ask", answer)
    module = request().module
    module.system = system
    r = t.ParseRequest(module=module, prompts={}, text="甲", index=[
        t.EntityName(name="甲", kind="人物")])
    asyncio.run(t.parse(r))
    assert "templateName" in t.review_guide(system)
    assert "禁止凭记忆" not in t.review_guide(system)


def test_browser_prep_protocol_and_evidence(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    app = FastAPI()
    app.include_router(t.router)
    app.dependency_overrides[t.require_admin] = lambda: True
    calls = []

    async def answer(r, task, data, schema):
        calls.append(data)
        return t.Entries(entries=[
            t.Entry(kind="地点", name="书馆", text="闭馆", quote="书馆闭馆"),
            t.Entry(kind="规则", name="无依据", text="收费", quote="票价"),
        ])

    monkeypatch.setattr(t, "ask", answer)
    client = TestClient(app, headers={"origin": "http://localhost"})
    body = dict(module=request().module.model_dump(), prompts={}, text="书馆闭馆")
    for route in ("/table/prep-index", "/table/parse"):
        assert client.post(route, json=body).status_code == 409
    assert not calls
    body.update(prep_protocol="baseline-3")
    result = client.post("/table/parse", json=body)
    assert result.status_code == 200, result.text
    assert "existing" not in calls[0]
    assert [row["name"] for row in result.json()["entries"]] == ["书馆", "无依据"]

@pytest.mark.parametrize("name,wrong,correct", [("飞行惊惧兽", (13, 39), (16, 49)), ("思想间谍", (13, 33), (13, 27))])
def test_stat_block_requires_page_evidence(name, wrong, correct):
    pages = t.source_pages(f"【第6页】{name}加入战斗。\n【第14页】{name}\nAC：{correct[0]}（皮甲）\nHP：{correct[1]}（骰式）")
    for page, stats in [(6, wrong), (14, correct)]:
        row = t.Entry(kind="怪物", name=name, page=page, text="【特性】偷袭额外2d6【战术】加入战斗",
                      numbers=f"护甲等级：{stats[0]}\n生命值：{stats[1]}\n【动作】攻击")
        warnings = []
        t.verify_stat_source(row, pages, warnings)
        assert bool(row.numbers) == (page == 14)
        assert bool(warnings) == (page == 6)
        assert "加入战斗" in row.text
        assert ("偷袭" in row.text) == (page == 14)


def test_partial_stats_preserve_original():
    row = t.Entry(kind="人物", name="甲", text="证人", numbers="护甲等级：12\n生命值：99")
    t.verify_stat_source(row, t.source_pages("甲（ac12，贵族）"), [])
    assert row.numbers == "护甲等级：12"


def test_validate_scene_structure_flags_unlinked_scene_mentions_and_orphans():
    entries = [
        t.Entry(id="loc1", kind="地点", name="焦盘实验室", text="实验室"),
        t.Entry(id="npc1", kind="人物", name="德林穆恩", text="学者"),
        t.Entry(id="item1", kind="宝藏与物品", name="耳塞", text="防护耳塞"),
        t.Entry(
            id="sc1",
            kind="场景",
            name="启动装置",
            text="德林穆恩戴上耳塞启动装置。",
            links=[t.Relation(to="焦盘实验室", label="发生于"), t.Relation(to="德林穆恩", label="在场")],
        ),
        t.Entry(id="sc2", kind="场景", name="街头遭遇", text="无地点连接"),
        t.Entry(id="ev1", kind="事件", name="装置过载", text="突然爆炸"),
        t.Entry(
            id="ev2",
            kind="事件",
            name="正常事件",
            text="已关联",
            links=[t.Relation(to="场景:启动装置", label="属于场景")],
        ),
    ]
    warnings = []
    t.validate_scene_structure(entries, warnings)
    assert any("启动装置" in w and "耳塞" in w and "德林穆恩" not in w for w in warnings)
    assert any("街头遭遇" in w and "未关联所属地点" in w for w in warnings)
    assert any("装置过载" in w and "未关联所属场景" in w for w in warnings)
    assert not any("正常事件" in w for w in warnings)
    assert "地点>场景>事件" in t.PREP_GUIDE
    assert "地点>场景>事件" in t.PREP_GUIDE_DND


def test_extraction_prompt_and_tools_include_scene_hierarchy_for_both_systems():
    for system in ("coc", "dnd"):
        tools = t.tools_for(system)
        assert "order" in tools["场景"]["fields"]
        play_prompt = t.extraction_prompt(system, "play")
        assert "地点>场景>事件" in play_prompt
        assert "反向挂回对应场景" in play_prompt
        assert "order" in play_prompt
    assert "并行事件" in t.BASELINE_OUTPUT
    assert "属于场景" in t.BASELINE_OUTPUT


def test_normalize_kind_maps_cross_system_synonyms():
    dnd_tools = t.tools_for("dnd")
    coc_tools = t.tools_for("coc")
    assert t.normalize_kind("组织", "dnd", dnd_tools) == "派系"
    assert t.normalize_kind("公会", "dnd", dnd_tools) == "派系"
    assert t.normalize_kind("物品", "dnd", dnd_tools) == "宝藏与物品"
    assert t.normalize_kind("线索", "dnd", dnd_tools) == "传闻与线索"
    assert t.normalize_kind("派系", "coc", coc_tools) == "组织"
    assert t.normalize_kind("宝藏与物品", "coc", coc_tools) == "物品"
    assert t.normalize_kind("传闻与线索", "coc", coc_tools) == "线索"
    assert t.normalize_kind("完全未知分类", "dnd", dnd_tools) == "完全未知分类"


def test_parse_calls_verify_stat_source_and_clears_hallucinated_stats(monkeypatch):
    async def fake_ask(r, task, data, schema):
        return t.Entries(entries=[
            t.Entry(
                id="fake",
                kind="怪物",
                name="思想间谍",
                page=6,
                text="擅长伪装。",
                numbers="护甲等级：13（镶嵌皮甲）\n生命值：33（6d8+6）\n挑战等级：2（450 XP）",
            ),
            t.Entry(
                id="real",
                kind="怪物",
                name="思想间谍",
                page=16,
                text="【特性】\n灵巧动作：附赠动作疾走。",
                numbers="护甲等级：13（皮甲）\n生命值：27（6d8）\n挑战等级：1（200XP）",
            ),
        ])

    monkeypatch.setattr(t, "ask", fake_ask)
    module = request().module
    module.system = "dnd"
    req = t.ParseRequest(
        module=module,
        prompts={},
        text="【第6页】思想间谍擅长伪装。\n【第16页】思想间谍 护甲等级：13（皮甲） 生命值：27（6d8）",
    )
    res = asyncio.run(t.parse(req))
    by_page = {e.page: e for e in res.entries}
    assert by_page[6].numbers is None
    assert "擅长伪装" in by_page[6].text
    assert by_page[16].numbers is not None and "27" in by_page[16].numbers
    assert any("未匹配本段原文" in w for w in res.warnings)
