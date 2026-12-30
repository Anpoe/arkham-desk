"""Owner workflow against the real Streamable HTTP router, without a listening socket."""
import asyncio
from contextlib import asynccontextmanager
import json
import os

import httpx2
import pytest
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from backend.config import SessionLocal
from backend.main import app
from backend.models.hosting import HostReceipt
from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_personal_mcp import bridge as bridge
from backend.tests._mcp import call_error, call_text, make_key, result_of


@asynccontextmanager
async def session(key):
    async with httpx2.AsyncClient(
        transport=httpx2.ASGITransport(app=app, client=("127.0.0.1", 55002)),
        headers={"X-API-Key": key}, trust_env=False,
    ) as client:
        async with streamable_http_client("http://127.0.0.1/personal-mcp", http_client=client,
                                          terminate_on_close=False) as (read, write):
            async with ClientSession(read, write) as sdk:
                await sdk.initialize()
                yield sdk


async def asked(sdk, tool, **params):
    response = await sdk.call_tool(tool, params)
    assert not response.is_error, response
    return json.loads(response.content[0].text)


def grant(p, *capabilities, **kwargs):
    answer = p.client.post(p.panel, headers=p.h, json=dict(
        **p.actor, mode=kwargs.pop("mode", "review"), capabilities=capabilities, **kwargs))
    assert answer.is_success, answer.text
    return answer.json()["key"]


def test_sdk_lost_reply(bridge):
    p = bridge
    key = grant(p)

    async def run():
        async with session(key) as sdk:
            tools = {t.name: t for t in (await sdk.list_tools()).tools}
            status = await asked(sdk, "personal_read")
            assert status["bound"] and not status["approval_by_client"]
            assert tools["personal_propose"].input_schema["properties"]["action"]["enum"] == status["propose"]
            assert "create" not in status["propose"]
            args = dict(campaign_id=p.cid, request_id=uid(), revision=status["revision"],
                        action="prepare_note", body="Lantern")
            await asked(sdk, "personal_propose", **args)
        row, = p.inbox()
        assert p.confirm(row).is_success
        async with session(key) as sdk:
            found = await asked(sdk, "personal_read", campaign_id=p.cid, section="recent")
            rid = found["items"][0]["request_id"]
            assert rid == args["request_id"]
            ticket = await asked(sdk, "personal_receipt", campaign_id=p.cid, request_id=rid)
            assert ticket["status"] == "applied"
            assert (await asked(sdk, "personal_propose", **args))["status"] == "applied"
        assert len(p.read(p.c)["notes"]) == 1

    asyncio.run(run())


def test_scene_in_one_call(bridge):
    from backend.tests.test_stage import put, link
    p = bridge
    key = grant(p)
    mid = uid()
    root, s, monster = uid(), uid(), uid()
    doc = dict(title="雾港", entries=[
        dict(id=root, name="地底", aliases=["下水道"], kind="地点"),
        dict(id=s, name="闸门", kind="场景", links=[dict(to=root),dict(to=monster)]),
        dict(id=monster, name="守卫", kind="怪物", text="x"*20000)])
    put(p,mid,doc)
    link(p,p.c,mid)
    candidates = p.read(p.c)["candidates"]
    place = p.send(p.c, "place", source=candidates[0]["source"])["ids"][0]
    scene = p.send(p.c, "scene", source=candidates[1]["source"], target=place)["ids"][0]
    person = p.send(p.c, "person", label="阿洛")["ids"][0]
    p.send(p.c, "cast", target=scene, selections=[dict(person=person, purpose="巡逻")])
    before = p.read(p.c)
    def read(**args):
        return json.loads(call_text(p.m,key,"personal_read",args))
    response = read(section="scene", query="下水道")
    missing = read(section="scene", query="空地")
    assert "shorter" in missing["next"] and "rules" not in response["next"] and "page" not in response["next"]
    assert response["match"]=="unique" and response["latest"] is None
    assert response["cast"]["items"][0]["name"]=="阿洛"
    assert response["cast"]["items"][0]["met_in_campaign"] is False
    assert response["scenes"]["total"]==1 and response["monsters"]["total"]==1
    assert len(json.dumps(response).encode()) < 8000
    locator = response["monsters"]["items"][0]["locator"]
    assert len(read(section="detail",campaign_id=p.cid,target=locator)["items"][0]["entry"]["text"])==20000
    assert p.read(p.c)==before
    doc["entries"][0]["name"]="新街"
    put(p,mid,doc)
    assert read(section="scene", query="地底")["choices"][0]["name"]=="新街"
    p.send(p.c,"place",label="新街")
    assert read(section="scene",query="新街")["match"]=="ambiguous"
    call_error(p.m,key,"personal_read",dict(campaign_id=p.cid,section="page",target=uid()))


def test_search_scope_and_snapshot(bridge):
    p = bridge
    key = grant(p, "wiki")
    another = grant(p)
    for i in range(21):
        p.send(p.c,"note",body=f"North clue {i}")
    p.send(p.new(),"note",body="North clue other campaign")
    p.client.post(p.c.removesuffix("/hosting")+"/wiki", headers=p.h,
                  json=dict(title="North clue Wiki",body="Watch",visibility="gm")).raise_for_status()
    args = dict(section="search",campaign_id=p.cid, query="North clue")
    first = json.loads(call_text(p.m,key,"personal_read",args))
    assert first["total"]==22 and first["next_offset"]==20
    restricted = json.loads(call_text(p.m,another,"personal_read",args))
    assert restricted["total"]==21
    page = dict(args, offset=20, revision=first["revision"],snapshot=first["snapshot"])
    last = json.loads(call_text(p.m,key,"personal_read",page))
    assert last["returned"]==2
    wiki, = [r for r in last["items"] if r["kind"]=="wiki"]
    call_error(p.m,another,"personal_read",dict(campaign_id=p.cid,section="detail",target=wiki["locator"]))
    call_error(p.m,key,"personal_read",dict(page,query="North"))
    p.send(p.c,"note",body="New")
    call_error(p.m,key,"personal_read",page)


def test_recent_same_revision(bridge):
    p = bridge
    key = grant(p)
    other = grant(p)
    texts = ["明天也许去第十区", "这次先不走"]
    for text in texts:
        call_text(p.m, key, "personal_propose", dict(
            campaign_id=p.cid, action="prepare_note", revision=0, request_id=uid(), body=text))
    args = dict(campaign_id=p.cid, section="recent")
    rows = json.loads(call_text(p.m, key, "personal_read", args))["items"]
    assert {row["excerpt"] for row in rows} == set(texts)
    assert not json.loads(call_text(p.m, other, "personal_read", args))["items"]
    for row in rows:
        ticket = dict(campaign_id=p.cid, request_id=row["request_id"])
        call_error(p.m, other, "personal_receipt", ticket)
        detail = json.loads(call_text(p.m, key, "personal_receipt", ticket))
        assert detail["draft"]["body"] == row["excerpt"] and detail["status"] == "pending"


def test_create_does_not_change_binding(bridge):
    p = bridge
    key = grant(p)
    args = dict(campaign_id=p.cid, request_id=uid(), revision=0, action="create", label="North")
    call_error(p.m, key, "personal_propose", args)
    allowed = grant(p, "create")
    call_text(p.m, allowed, "personal_propose", args)
    row, = p.inbox()
    assert p.confirm(row).is_success
    receipt = json.loads(call_text(p.m, allowed, "personal_receipt",
                                   dict(campaign_id=p.cid, request_id=args["request_id"])))
    other = receipt["target_campaign_id"]
    assert other != p.cid
    call_error(p.m, allowed, "personal_read", dict(campaign_id=other))
    assert json.loads(call_text(p.m, allowed, "personal_read", {}))["campaign_id"] == p.cid
    # A pre-upgrade request had no capability list. The owner can still review it.
    with SessionLocal() as db:
        from backend.models import ApiKey
        from backend.services.campaigns.connection import binding
        db.get(ApiKey, row["connection"]).permissions = binding(
            p.actor["actor"], p.actor["generation"], p.cid, "review")
        old = db.get(HostReceipt, (p.actor["actor"], args["request_id"]))
        copy = dict(old.result, status="pending", operation=uid())
        rid = uid()
        copy.update(request_id=rid, draft=dict(args, request_id=rid))
        db.add(HostReceipt(actor=p.actor["actor"], campaign_id=p.cid, action="proposal",
                           request_id=rid, result=copy))
        db.commit()
    legacy, = p.inbox()
    assert legacy["can_apply"] and p.confirm(legacy).is_success
    assert json.loads(call_text(p.m, allowed, "personal_receipt",
                                dict(campaign_id=p.cid, request_id=rid)))["status"] == "applied"


def test_generic_ambiguous_prompt_and_visit(bridge):
    from backend.models import Campaign
    p = bridge
    p.new()
    key = make_key(p.client, p.h, {"campaigns":"write"})
    assert len(result_of(p.m, key, "tools/list")["tools"]) == 5
    prompt = result_of(p.m, key, "prompts/get", {"name":"prep_session","arguments":{"campaign":"North"}})
    assert len(prompt["messages"]) == 1
    with SessionLocal() as db:
        stamp = db.get(Campaign, p.cid).last_accessed_at
    call_text(p.m, key, "get_campaign", dict(campaign_id=p.cid))
    with SessionLocal() as db:
        assert stamp == db.get(Campaign, p.cid).last_accessed_at


@pytest.mark.skipif(os.getenv("ARKHAM_SDK_PROBE") != "1", reason="Interactive synthetic client")
def test_interactive(bridge):
    """One line per SDK request. Only the fixture operator can review via the app session."""
    p = bridge
    p.new()
    place = p.send(p.c, "place", label="下水道")["ids"][0]
    scene = p.send(p.c, "scene", label="闸门", target=place)["ids"][0]
    person = p.send(p.c, "person", label="阿洛")["ids"][0]
    p.send(p.c, "cast", target=scene, selections=[dict(person=person, purpose="巡逻")])
    key = grant(p, *filter(None, os.getenv("ARKHAM_TEST_GRANTS", "").split(",")),
                mode=os.getenv("ARKHAM_TEST_MODE", "review"))

    async def run():
        async with session(key) as sdk:
            print("READY", flush=True)
            while True:
                try:
                    line = input().strip()
                except EOFError:
                    break
                if line == "exit":
                    break
                if line == "list":
                    data = [t.model_dump(exclude_none=True) for t in (await sdk.list_tools()).tools]
                elif line == "owner":
                    data = p.inbox()
                elif line.startswith("approve "):
                    matches = [r for r in p.inbox() if r["draft"]["request_id"] == line.split()[1]]
                    data = p.confirm(matches[0]).json() if matches else "Unknown request"
                else:
                    command = json.loads(line)
                    response = await sdk.call_tool(command["name"], command.get("arguments", {}))
                    data = response.content[0].text
                print(data if isinstance(data,str) else json.dumps(data, ensure_ascii=False), flush=True)

    asyncio.run(run())
