from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.auth import CurrentUser, get_current_user
from backend.routers import table_data as t


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(t.paths, "DB_PATH", str(tmp_path / "test.db"))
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
    body = dict(kind="settings", id="preferences", revision=0,
                value={"stories": [{"campaign": True, "id": "s"}]},
                chapters=[{"id": "one", "storyId": "s"}, {"id": "one", "storyId": "s"}])
    assert client.put(url, json=body).status_code == 409
    assert client.get(url).json() == {"modules": [], "sessions": [], "settings": {}, "revision": 0}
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
    assert client.get(url).json() == {"revision": 4, "modules": [], "sessions": [], "settings": {}}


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
