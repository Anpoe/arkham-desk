"""Synthetic originals and two temporary SQLite stores only."""

import pytest

from backend.config import SessionLocal, paths
from backend.models import Campaign
from backend.models.hosting import HostOrigin, HostSource
from backend.tests.test_api_keys import _create, _k, _user
from backend.tests.test_preparation import prep as prep, uid

pytestmark = pytest.mark.sqlite_only
LIB = "/api/table/library"


def put(p, mid, doc):
    rev = p.client.get(LIB, headers=p.h).json()["revision"]
    r = p.client.put(
        LIB, headers=p.h, json=dict(kind="modules", id=mid, value=doc, revision=rev)
    )
    assert r.is_success, r.status_code


def link(p, c, mid, detach=False):
    src = p.client.get(
        "/api/campaigns/hosting/source", headers=p.h, params=dict(kind="module", key=mid)
    ).json()
    body = dict(
        **p.actor, request_id=uid(), kind="module", source_id=mid, page=1,
        digest=src["digest"], expected_page=int(detach),
    )
    if detach:
        body["detach_revision"] = p.read(c)["revision"]
    assert p.client.post(c + "/origins", headers=p.h, json=body).is_success


def read(p, c):
    r = p.client.get(c + "/stage", headers=p.h)
    assert r.status_code == 200 and "no-store" in r.headers["cache-control"]
    return r.json()


def test_stage_live_projection(prep):
    p = prep
    c, other = p.new(), p.new()
    mid, a, b = uid(), uid(), uid()
    hidden = "NEVER_RETURN"
    edge = dict(to=b, label="敲门")
    scene = dict(
        id=a, kind="场景", name="阁楼", text="脚步声", secret=True, disclosure="来信",
        order=1, links=[edge], branches=[edge], when="黄昏", page=7,
        facts=[dict(label="检定", text="察觉", related=[b])],
    )
    person = dict(id=b, kind="人物", name="安娜", identity="邮差", appearance="灰衣",
                  goal="送信", text="不愿离开")
    art = dict(id=uid(), title="雨", kind="gallery", entryId=a, page=7, category="CG")
    doc = dict(
        title="港", system="dnd", documents=[dict(text=hidden)], prompts=dict(model=hidden),
        settings=dict(key=hidden), source=hidden, assets=[dict(art, url=hidden, thumb=hidden)],
        entries=[dict(scene, quote=hidden, links=[dict(edge, model=hidden)],
                      facts=[dict(scene["facts"][0], quote=hidden)]), person],
    )
    put(p, uid(), dict(title=hidden, entries=[]))
    put(p, mid, doc)
    link(p, c, mid)
    assert read(p, other) == dict(**p.actor, campaign_id=other.split("/")[-2],
                                  revision=p.read(other)["revision"], modules=[], unavailable=[])
    play = p.client.get(c, headers=p.h).json()
    lib = p.client.get(LIB, headers=p.h).json()
    expected = {k: play[k] for k in ("actor", "campaign_id", "generation", "revision")}
    module = dict(id=mid, title="港", system="dnd", entries=[scene, person], assets=[art])
    assert read(p, c) == dict(**expected, modules=[module], unavailable=[])
    assert p.client.get(c, headers=p.h).json() == play
    assert p.client.get(LIB, headers=p.h).json() == lib
    put(p, mid, dict(doc, entries=[dict(scene, text="灯亮了"), person]))
    assert read(p, c)["modules"][0]["entries"][0]["text"] == "灯亮了"
    plan = dict(id=uid(), kind="cue", name="来信", entries=[b], media=["gallery:" + art["id"]])
    put(p, mid, dict(doc, resources=[dict(art, url=hidden)],
                     scenePlans=[dict(plan, trigger="", related=[], notes=hidden)]))
    loaded = read(p, c)["modules"][0]
    assert loaded["resources"] == [art] and loaded["scenePlans"] == [plan]
    assert hidden not in str(loaded)
    link(p, c, mid, detach=True)
    detached = read(p, c)
    assert detached["modules"] == detached["unavailable"] == []


def test_stage_requires_proven_history(prep):
    p = prep
    c = p.new()
    cid, mid = c.split("/")[-2], uid()
    event = dict(id=uid(), name="潮起", kind="事件", text="海水漫过门槛")
    event["global"] = True
    put(p, mid, dict(title="潮汐", entries=[event]))
    link(p, c, mid)
    assert read(p, c)["modules"][0]["entries"] == [event]
    with SessionLocal() as db:
        db.get(HostOrigin, (cid, "module", mid)).digest = "1" * 64
        db.get(HostSource, (cid, mid)).digest = "1" * 64
        db.commit()
    v = read(p, c)
    assert not v["modules"] and v["unavailable"] == [mid]


def test_stage_permissions(prep, player_headers):
    p = prep
    c = p.new()
    mid = uid()
    put(p, mid, dict(title="Private", entries=[]))
    link(p, c, mid)
    _, other = _user(p.client, p.h, "admin")
    key, _ = _create(p.client, p.h, {"*": "write"})
    for h in (other, player_headers, _k(key), {}):
        r = p.client.get(c + "/stage", headers=h)
        assert r.status_code in (401, 403, 404) and mid not in r.text
    with SessionLocal() as db:
        db.get(Campaign, c.split("/")[-2]).is_gm_campaign = True
        db.commit()
    assert p.client.get(c + "/stage", headers=p.h).status_code == 404


def test_stage_unverified_and_missing(prep, monkeypatch, tmp_path):
    p = prep
    c = p.new()
    a, b = uid(), uid()
    for mid in (a, b):
        put(p, mid, dict(title=mid, entries=[]))
        link(p, c, mid)
    with SessionLocal() as db:
        db.get(HostSource, (c.split("/")[-2], a)).digest = "0" * 64
        db.commit()
    v = read(p, c)
    assert v["unavailable"] == [a] and [m["id"] for m in v["modules"]] == [b]
    monkeypatch.setattr(paths, "DB_PATH", str(tmp_path / "unknown.db"))
    v = read(p, c)
    assert v["unavailable"] == sorted([a, b]) and not v["modules"]
    assert not (tmp_path / "table.sqlite3").exists()
