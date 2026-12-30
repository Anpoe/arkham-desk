import pytest
from fastapi import HTTPException

from backend.auth import CurrentUser
from backend.services.roll_commands import Command, execute
from backend.tests.test_stage import prep as prep, put, link, uid


@pytest.mark.sqlite_only
def test_tables_follow_verified_campaign_sources(prep):
    user = CurrentUser(prep.actor["actor"], "desk", "admin")
    route = prep.new()
    cid = route.split("/")[-2]
    other = prep.new().split("/")[-2]
    mid, sid, tid = uid(), uid(), uid()
    put(prep, mid, dict(title="林地", entries=[
        dict(id=sid, kind="场景", name="营地", links=[dict(to=tid)]),
        dict(id=tid, kind="随机表", name="天气", page=8, text="|2D6|结果|\n|2–12|晴|"),
    ]))
    link(prep, route, mid)
    options = dict(campaign_id=cid, module=mid, scene_id=sid)
    result = execute(user, Command(operation="list", **options), desktop=True)
    assert [r["entry_id"] for r in result["rows"]] == [tid]
    cmd = Command(operation="draw", entry_id=tid, **options)
    receipt = execute(user, cmd, "weather", desktop=True)
    assert receipt["result"] == "晴" and receipt["source"] == "林地 · p.8"
    assert execute(user, cmd, "weather", desktop=True) == receipt
    with pytest.raises(HTTPException):
        execute(user, cmd.model_copy(update={"campaign_id":other}), "wrong", desktop=True)
    with pytest.raises(HTTPException):
        execute(user, cmd, "unbound")
