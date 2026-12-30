from pathlib import Path

import pytest

from backend.services import prop_art
from backend.tests.test_table_host import client as client, game as game, save

ASSET = Path(__file__).parents[2] / "frontend/src/views/table"


def test_art_budget_and_recovery(game, monkeypatch):
    client, _, _, _ = game
    module = dict(
        title="失踪钟表匠",
        system="coc",
        entries=[
            dict(id="1", name="怀表", kind="物品", appearance="短链"),
            dict(id="2", name="暗号", kind="物品", secret=True),
            dict(id="3", name="相片", kind="物品"),
        ],
        assets=[dict(id="existing", public=True, entryId="3")],
    )
    assert save(client, 2, "modules", "m", module).is_success

    def request(action="status", **kw):
        return client.post("/table/prop-art", json=dict(module="m", action=action, **kw))

    monkeypatch.delenv("ARKHAM_PROP_IMAGE_KEY", raising=False)
    assert not request().json()["enabled"]
    assert request("configure", scope="both", limit=4).status_code == 409
    monkeypatch.setenv("ARKHAM_PROP_IMAGE_KEY", "fake")
    result = request("configure", scope="both", limit=4).json()
    assert [r["prompt"] for r in result["items"]] == ["怀表 短链"]
    key = result["items"][0]["key"]
    calls = []

    def fake(prompt):
        calls.append(prompt)
        if len(calls) == 1:
            raise prop_art.httpx.ReadTimeout("timeout")
        if len(calls) == 4:
            assert request("cancel").is_success
        return (ASSET / ("watch-v1.png" if len(calls) == 2 else "watch-back-v1.png")).read_bytes()

    monkeypatch.setattr(prop_art, "render", fake)
    assert request("generate", key=key).json()["status"] == "failed"
    assert request("generate", key=key).json()["status"] == "failed" and len(calls) == 1

    def row():
        return request().json()["items"][0]

    def retry():
        return request("retry", key=key, version=row()["latest"])

    assert retry().json()["status"] == "ready"
    first = row()["active"]
    game_doc = client.get("/table/library").json()["sessions"][0]
    game_doc["state"]["props"] = [
        dict(
            id="short", name="怀表", description="短链", owner="pc", origin="e", template="item-v1"
        )
    ]
    assert save(client, 3, "sessions", "s", game_doc).is_success
    assert request(branch="s").json()["items"][0]["active"] == first
    assert (
        request("read", key=key, version=first, thumb=True)
        .json()["src"]
        .startswith("data:image/png;base64,")
    )
    assert retry().json()["status"] == "ready" and row()["active"] != first
    assert request(branch="s").json()["items"][0]["active"] == first
    assert request("read", branch="s", key=key, version=row()["active"]).status_code == 409
    assert request("select", key=key, version=first).is_success and row()["active"] == first
    assert retry().json()["status"] == "cancelled"
    assert retry().status_code == 409 and len(calls) == 4
    assert request().json()["spent"] == 4


def test_bad_image():
    with pytest.raises(ValueError):
        prop_art.verify(b"X" * 16_000_001)
    with pytest.raises(OSError):
        prop_art.verify(b"no")


def test_scene_change_drops_late_result(game, monkeypatch):
    client, post, _, data = game
    monkeypatch.setenv("ARKHAM_PROP_IMAGE_KEY", "fake")
    doc = client.get("/table/library").json()["sessions"][0]
    doc["state"]["props"] = [
        dict(id=i, name="铜铃", description="磨损", owner="pc", origin="e", template="item-v1")
        for i in ("a", "b")
    ]
    assert save(client, 2, "sessions", "s", doc).is_success
    data["revision"] = 3
    assert post("start").is_success

    def request(**options):
        return client.post("/table/prop-art", json=dict(module="m", **options))

    def fake(prompt):
        doc["state"]["scene"] = "码头"
        assert save(client, 3, "sessions", "s", doc).is_success
        return (ASSET / "watch-v1.png").read_bytes()

    monkeypatch.setattr(prop_art, "render", fake)
    assert request(action="configure", scope="play", limit=1).is_success
    (row,) = request(branch="s").json()["items"]
    assert len(row["refs"]) == 2
    assert request(action="generate", branch="s", key=row["key"]).json()["status"] == "cancelled"
    assert "active" not in request(branch="s").json()["items"][0]


def test_subject_consent_priority_and_reuse(game, monkeypatch):
    client, _, _, _ = game
    monkeypatch.setenv("ARKHAM_PROP_IMAGE_KEY", "fake")
    module = dict(
        title="雾港",
        system="coc",
        entries=[
            dict(id="k", name="小刀", kind="物品"),
            dict(id="a", name="钟表匠", kind="人物", appearance="白发", text="秘密"),
            dict(id="s", name="门厅", kind="场景", links=[dict(to="a")]),
            dict(id="c", name="密信", kind="线索", secret=True),
            {"id": "b", "name": "怀表", "kind": "物品", "global": True},
        ],
    )
    assert save(client, 2, "modules", "m", module).is_success

    def request(**kw):
        return client.post("/table/prop-art", json=dict(module="m", **kw)).json()["items"]

    assert [x["id"] for x in request()] == ["b", "k"]
    rows = request(action="configure", scope="both", limit=1, includeWorld=True)
    assert [x["id"] for x in rows] == ["b", "a", "k", "s"]
    assert rows[1]["prompt"] == "人物肖像 · 钟表匠 白发"
    assert request() == rows
    doc = client.get("/table/library").json()["sessions"][0]
    doc["state"]["props"] = [
        dict(
            id="pc-a",
            name="钟表匠",
            description="白发",
            owner="pc",
            origin="e",
            template="item-v1",
            panel=dict(kind="dialogue"),
        )
    ]
    assert save(client, 3, "sessions", "s", doc).is_success
    assert request(branch="s")[0]["key"] == rows[1]["key"]
    request(action="configure", scope="both", limit=1)
    assert request(branch="s") == []
