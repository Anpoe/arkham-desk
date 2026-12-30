import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from backend.routers import table_prep as prep
from backend.tests.test_table_data import save
from backend.tests.test_table_host import client as client, game as game

URL = "/table/prep-tasks"
MCP = "/api/table/prep/mcp"


@pytest.fixture
def job(game, monkeypatch):
    c = game[0]
    monkeypatch.setattr(prep, "grants", {})
    c.app.include_router(prep.router)
    c.app.include_router(prep.mcp_router)
    module = dict(documents=[dict(id="a", text="钟" * 8000 + "结尾"), dict(id="b", text="未授权")])
    assert save(c, 2, "modules", "src", module).is_success
    spec = dict(
        module="src",
        document="a",
        revision=3,
        service="local",
        minutes=30,
        max_requests=2,
        request_id=str(uuid4()),
    )
    result = c.post(URL, json=spec)
    assert result.is_success, result.text
    return c, URL + "/" + result.json()["id"], spec


def pair(c, url):
    r = c.post(url + "/pair", json={"service": "local"})
    assert r.is_success, r.text
    return {
        "Authorization": "Bearer " + r.json()["token"],
        "Accept": "application/json, text/event-stream",
    }


def call(c, headers, name, **arguments):
    r = c.post(
        MCP,
        headers=headers,
        json=dict(
            jsonrpc="2.0",
            id=1,
            method="tools/call",
            params=dict(name="arkham_prep_" + name, arguments=arguments),
        ),
    )
    assert r.is_success, r.text
    return json.loads(r.json()["result"]["content"][0]["text"])


def test_resume(job):
    c, url, spec = job
    assert c.post(URL, json=spec).json() == c.get(url).json()
    assert c.post(URL, json=dict(spec, minutes=31)).status_code == 409
    assert c.post(url + "/pair", json={"service": "other"}).status_code == 403
    assert c.post(url + "/cancel", headers={"remote": "1"}).status_code == 403
    h = pair(c, url)
    assert c.post(MCP, headers=dict(h, origin="http://untrusted")).status_code == 403
    assert c.post("/api/table/host/mcp", headers=h).status_code == 401
    assert call(c, h, "status")["state"] == "active"
    rid = str(uuid4())
    args = dict(request_id=rid, offset=0)
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: call(c, h, "continue", **args), range(2)))
    assert sorted(len(r.get("source", "")) for r in results) == [0, 8000]
    assert c.post(url + "/pause").json()["state"] == "paused"
    draft = dict(request_id=rid, draft="幕后秘密")
    assert call(c, h, "submit", **draft)["offset"] == 8000
    assert call(c, h, "submit", **draft)["used"] == 1
    assert "error" in call(c, h, "submit", request_id=rid, draft="篡改")
    args = dict(request_id=str(uuid4()), offset=8000)
    assert "error" in call(c, h, "continue", **args)
    prep.grants.clear()
    assert c.post(url + "/resume").json()["state"] == "waiting"
    new = pair(c, url)
    assert c.post(MCP, headers=h).status_code == 401
    assert call(c, new, "status")["last_success"] == rid
    assert call(c, new, "receipt", request_id=rid)["draft"] == draft["draft"]
    assert c.get(URL).json()[0]["id"] == url.split("/")[-1]
    assert call(c, new, "continue", **args)["source"] == "结尾"
    assert call(c, new, "submit", request_id=args["request_id"], draft="终")["state"] == "completed"
    assert "幕后秘密" not in c.get(url).text + c.get("/table/library").text


@pytest.mark.parametrize("outcome", ["charged", "not_sent"])
def test_receipt_and_revoke(job, outcome):
    c, url, _ = job
    h = pair(c, url)
    before = c.get("/table/library").json()
    rid = str(uuid4())
    call(c, h, "continue", request_id=rid, offset=0)
    old = next(iter(prep.grants.values()))
    assert c.post(url + "/revoke").is_success
    with pytest.raises(prep.HTTPException):
        prep.run(old, prep.tasks.Submit(request_id=rid, draft="迟到"))
    new = pair(c, url)
    assert call(c, new, "status")["state"] == "check_receipt"
    assert "error" in call(c, new, "continue", request_id=str(uuid4()), offset=0)
    assert "error" in call(c, new, "submit", request_id=rid, draft="迟到")
    receipt = dict(request_id=rid, outcome=outcome)
    assert c.post(url + "/resolve", json=receipt).json()["used"] == int(outcome == "charged")
    assert c.post(url + "/resolve", json=receipt).status_code == 409
    assert "source" in call(c, new, "continue", request_id=str(uuid4()), offset=0)
    assert c.post(url + "/cancel").json()["state"] == "cancelled"
    assert c.post(url + "/resume").status_code == 409
    assert c.post(MCP, headers=new).status_code == 401
    assert before == c.get("/table/library").json()


def test_limits_and_scope(job, monkeypatch):
    from types import SimpleNamespace
    from backend.auth import CurrentUser, get_current_user

    c, url, spec = job
    other = c.post(URL, json=dict(spec, request_id=str(uuid4()), max_requests=1)).json()
    h = pair(c, URL + "/" + other["id"])
    rid = str(uuid4())
    assert "source" in call(c, h, "continue", request_id=rid, offset=0)
    assert call(c, h, "submit", request_id=rid, draft="private")["state"] == "exhausted"
    assert "error" in call(c, h, "continue", request_id=str(uuid4()), offset=8000)
    new = pair(c, url)
    assert "error" in call(c, new, "receipt", request_id=rid)
    assert "source" in call(c, new, "continue", request_id=rid, offset=0)
    monkeypatch.setattr(prep.tasks, "time", SimpleNamespace(time=lambda: other["expires"] + 20))
    assert c.get(url).json()["state"] == "expired"
    assert "error" in call(c, new, "submit", request_id=rid, draft="late")
    with monkeypatch.context() as m:
        m.setitem(
            c.app.dependency_overrides, get_current_user, lambda: CurrentUser("two", "two", "admin")
        )
        assert c.get(URL).json() == []
        assert c.get(url).status_code == 404


def test_changed_source(job):
    c, url, _ = job
    h = pair(c, url)
    rid = str(uuid4())
    assert "source" in call(c, h, "continue", request_id=rid, offset=0)
    assert save(c, 3, "modules", "src", dict(documents=[dict(id="a", text="revised")])).is_success
    assert "error" in call(c, h, "submit", request_id=rid, draft="obsolete")
    assert c.get(url).json()["offset"] == 0
