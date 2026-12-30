from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.auth import CurrentUser, get_current_user
from backend.routers import table_data as t


@pytest.fixture
def client(tmp_path, monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(t, "paths", SimpleNamespace(DB_PATH=str(tmp_path / "test.db")))
    from backend.models.db import init_db

    engine, _ = init_db(t.paths.DB_PATH)
    engine.dispose()
    app = FastAPI()
    app.include_router(t.router)
    app.dependency_overrides[get_current_user] = lambda: CurrentUser("one", "one", "admin")
    return TestClient(app)


url = "/table/library"


def save(client, rev, kind, id, value):
    return client.put(url, json=dict(revision=rev, kind=kind, id=id, value=value))


def test_admin_only(client):
    client.app.dependency_overrides[get_current_user] = lambda: CurrentUser("one", "one", "gm")
    assert client.get(url).status_code == 403
    assert save(client, 0, "modules", "m", {}).status_code == 403


def test_chapter_import_is_atomic(client):
    body = dict(
        kind="settings",
        id="preferences",
        revision=0,
        value={"stories": [{"campaign": True, "id": "s"}]},
        chapters=[{"id": "one", "storyId": "s"}, {"id": "one", "storyId": "s"}],
    )
    assert client.put(url, json=body).status_code == 409
    assert client.get(url).json() == {
        **t.scope(CurrentUser("one", "one", "admin")),
        "modules": [],
        "sessions": [],
        "settings": {},
        "revision": 0,
    }
    body["chapters"][1]["id"] = "two"
    assert client.put(url, json=body).json()["revision"] == 1
    assert {m["id"] for m in client.get(url).json()["modules"]} == {"one", "two"}
    assert client.put(url, json=body).status_code == 409


def test_library_lifecycle(client):
    assert save(client, 0, "sessions", "s", {"moduleId": "m"}).status_code == 422
    assert save(client, 0, "sessions", "s", {"moduleId": []}).status_code == 422
    assert save(client, 0, "modules", "m", {"title": "城市", "id": "override"}).is_success
    assert save(client, 1, "sessions", "s", {"moduleId": "m"}).is_success
    assert save(client, 2, "modules", "m", None).status_code == 409
    data = client.get(url).json()
    assert data["modules"] == [{"title": "城市", "id": "m"}]
    assert data["revision"] == 2
    assert save(client, 2, "sessions", "s", None).is_success
    assert save(client, 3, "modules", "m", None).is_success
    assert client.get(url).json() == {
        **t.scope(CurrentUser("one", "one", "admin")),
        "revision": 4,
        "modules": [],
        "sessions": [],
        "settings": {},
    }


def test_owner_isolation(client):
    prefs = {"global": {"style": "私人"}}
    assert save(client, 0, "settings", "preferences", prefs).is_success
    assert client.get(url).json()["settings"] == prefs
    client.app.dependency_overrides[get_current_user] = lambda: CurrentUser("two", "two", "admin")
    data = client.get(url).json()
    assert data["settings"] == {} and data["revision"] == 0


def test_concurrent_revisions(client):
    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(
            pool.map(lambda key: save(client, 0, "modules", key, {}).status_code, ["a", "b"])
        )
    assert sorted(codes) == [200, 409]
    data = client.get(url).json()
    assert data["revision"] == 1 and len(data["modules"]) == 1


def test_exact_receipt(client):
    from uuid import uuid4

    meta = client.get(url).json()
    assert meta["receipt_version"] == 1
    body = dict(
        kind="modules",
        id="m",
        revision=0,
        value={"title": "same"},
        actor=meta["actor"],
        generation=meta["generation"],
        request_id=str(uuid4()),
    )
    verify = url + "/verify"
    assert client.post(verify, json=body).json()["status"] == "absent"
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(lambda _: client.put(url, json=body).json(), range(2)))
    assert replies[0] == replies[1] and replies[0]["revision"] == 1
    assert (
        client.post(verify, json=dict(body, request_id=str(uuid4()))).json()["status"] == "absent"
    )
    assert save(client, 1, "modules", "m", {"title": "next"}).is_success
    assert client.post(verify, json=body).json() == dict(
        replies[0], status="applied", current_revision=2
    )
    assert client.put(url, json=body).json() == replies[0]
    assert client.get(url).json()["modules"][0]["title"] == "next"
    for change in [
        dict(actor="other"),
        dict(generation=str(uuid4())),
        dict(value={"title": "next"}),
        dict(id="new"),
        dict(revision=2),
        dict(cleanup=True),
    ]:
        altered = dict(body, **change)
        assert (
            client.put(url, json=altered).status_code
            == client.post(verify, json=altered).status_code
            == 409
        )
    client.app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        "other", "other", "admin"
    )
    assert client.post(verify, json=body).status_code == 409
    assert client.post(verify, json=dict(body, actor="other")).json()["status"] == "absent"


def test_remove_story_keeps_modules_and_saves(client):
    assert save(client, 0, "settings", "preferences", {"stories": [{"id": "s"}, {"id": "other"}]}).is_success
    assert save(client, 1, "modules", "m", {"storyId": "s", "source": "原文"}).is_success
    assert save(client, 2, "modules", "n", {"storyId": "other"}).is_success
    assert save(client, 3, "sessions", "game", {"moduleId": "m"}).is_success
    body = dict(kind="settings", id="preferences", removeStory="s", revision=4, value={"stories": [{"id": "other"}]})
    assert client.put(url, json=dict(body, revision=3)).status_code == 409
    assert client.put(url, json=body).json()["revision"] == 5
    state = client.get(url).json()
    modules = {m["id"]: m for m in state["modules"]}
    assert modules["m"]["source"] == "原文" and "storyId" not in modules["m"]
    assert modules["n"]["storyId"] == "other" and state["sessions"][0]["moduleId"] == "m"
    assert state["settings"] == body["value"]
