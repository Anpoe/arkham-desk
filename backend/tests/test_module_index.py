"""Only synthetic libraries, campaigns and sessions."""

from contextlib import closing

import pytest

from backend.config import SessionLocal, paths
from backend.models import Campaign
from backend.routers.table_data import connect
from backend.services.pairing import path_for
from backend.tests.test_api_keys import _create, _k, _user
from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_stage import LIB, link, put

pytestmark = pytest.mark.sqlite_only


def test_index_unused(prep):
    p = prep
    path = path_for(paths.DB_PATH)
    if path.exists():
        pytest.skip("Run separately in a fresh test process for the unused pair")
    c = p.new()
    r = p.client.get(c + "/module-index", headers=p.h)
    assert r.json() == dict(**p.actor, campaign_id=c.split("/")[-2], revision=0, modules=[])
    assert not path.exists()


def test_index_projection_and_owner(prep):
    # The shared suite admin may already own modules from earlier tests.
    # Exercise the exact two-entry projection under an independent owner.
    p = prep
    _, p.h = _user(p.client, p.h, "admin")
    ctx = p.client.get("/api/campaigns/hosting/recent", headers=p.h).json()
    p.actor = dict(actor=ctx["actor"], generation=ctx["generation"])
    c = p.new()
    url = c + "/module-index"
    a, b = uid(), uid()
    private = "DO_NOT_INCLUDE"
    _, other = _user(p.client, p.h, "admin")
    rev = p.client.get(LIB, headers=other).json()["revision"]
    assert p.client.put(
        LIB, headers=other,
        json=dict(kind="modules", id=a, value=dict(title=private, entries=[]), revision=rev),
    ).is_success
    entries = [
        dict(id="x" * 128, kind="地点", name="港口", text=private),
        dict(id="x" * 129, kind="地点", name="城堡"),
        dict(id="", kind="人物", name="甲"),
        dict(id=uid(), kind="人物", name="　 "),
        dict(id=uid(), kind="人物", name="乙"),
        dict(id=uid(), kind="人物", name="丙"),
        dict(id=uid(), kind="场景", name="门口"),
        dict(id=uid(), kind="事件", name="风暴"),
        dict(id=1, kind="场景", name="无效"),
    ]
    put(p, a, dict(title="港", entries=entries, prompts=dict(key=private)))
    put(p, b, dict(title="岛", entries=[], documents=[dict(text=private)]))
    link(p, c, b)
    before = p.client.get(LIB, headers=p.h).json()
    stage = p.client.get(c, headers=p.h).json()
    r = p.client.get(url, headers=p.h)
    assert r.is_success and "no-store" in r.headers["cache-control"]
    assert r.json() == dict(
        **p.actor, campaign_id=c.split("/")[-2], revision=before["revision"],
        modules=[
            dict(id=b, title="岛", places=0, scenes=0, people=0),
            dict(id=a, title="港", places=1, scenes=1, people=2),
        ],
    )
    for index, mid in enumerate([b, a]):
        preview = p.client.get(
            "/api/campaigns/hosting/source", params={"kind": "module", "key": mid}, headers=p.h
        )
        assert preview.is_success and private not in preview.text
        assert preview.json()["summary"] == r.json()["modules"][index]
    assert p.client.get(LIB, headers=p.h).json() == before
    assert p.client.get(c, headers=p.h).json() == stage
    put(p, a, dict(title="新港", entries=[]))
    changed = p.client.get(url, headers=p.h).json()
    assert changed["revision"] == before["revision"] + 1
    assert changed["modules"][0] == dict(id=a, title="新港", places=0, scenes=0, people=0)


def test_index_permissions(prep, player_headers):
    p = prep
    c = p.new()
    url = c + "/module-index"
    _, other = _user(p.client, p.h, "admin")
    key, _ = _create(p.client, p.h, {"*": "write"})
    for h in (other, player_headers, _k(key), {}):
        assert p.client.get(url, headers=h).status_code in (401, 403, 404)
    for group in (False, True):
        with SessionLocal() as db:
            row = db.get(Campaign, c.split("/")[-2])
            row.is_archived = not group
            row.is_gm_campaign = group
            db.commit()
        assert p.client.get(url, headers=p.h).status_code == 409


def test_index_busy_and_lost(prep, tmp_path, monkeypatch):
    p = prep
    url = p.new() + "/module-index"
    put(p, uid(), dict(title="港口", entries=[]))
    with closing(connect(False)) as store:
        store.execute("BEGIN IMMEDIATE")
        assert p.client.get(url, headers=p.h).status_code == 409
    assert p.client.get(url, headers=p.h).is_success
    monkeypatch.setattr(paths, "DB_PATH", str(tmp_path / "lost.db"))
    assert p.client.get(url, headers=p.h).status_code == 409
    assert not (tmp_path / "table.sqlite3").exists()
