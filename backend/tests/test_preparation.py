from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from backend.config import SessionLocal
from backend.models.hosting import HostState, HostReceipt, HostPreparationNote


def uid():
    return str(uuid4())


@pytest.fixture
def prep(client, admin_headers):
    class App:
        def __init__(self):
            self.h = admin_headers
            self.client = client
            ctx = client.get("/api/campaigns/hosting/recent", headers=self.h).json()
            self.actor = dict(actor=ctx["actor"], generation=ctx["generation"])

        def new(self):
            r = client.post(
                "/api/campaigns/hosting/create",
                headers=self.h,
                json=dict(
                    **self.actor, campaign={"name": "North"}, intent="create", request_id=uid()
                ),
            )
            assert r.is_success, r.text
            return "/api/campaigns/" + r.json()["campaign_id"] + "/hosting"

        def read(self, c):
            r = client.get(c + "/preparation", headers=self.h)
            assert r.is_success, r.text
            return r.json()

        def cmd(self, c, action, **kw):
            return dict(
                **self.actor,
                request_id=uid(),
                revision=self.read(c)["revision"],
                action=action,
                **kw,
            )

        def post(self, c, b, suffix=""):
            return client.post(c + "/preparation" + suffix, headers=self.h, json=b)

        def send(self, c, action, **kw):
            r = self.post(c, self.cmd(c, action, **kw))
            assert r.is_success, r.text
            return r.json()

        def play(self, c, action, **kw):
            r = client.post(c, headers=self.h, json=self.cmd(c, action, **kw))
            assert r.is_success, r.text
            return r.json()["session_id"]

    return App()


def test_blank_roundtrip(prep, client, player_headers):
    p = prep
    c = p.new()
    b = p.cmd(c, "note", body="记得敲门")
    assert p.post(c, b, "/verify").json() == dict(receipt=None, retryable=True)
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: p.post(c, b), range(2)))
    assert all(r.status_code == 200 for r in results)
    receipt = results[0].json()
    assert receipt == results[1].json()
    n = receipt["ids"][0]
    a = p.send(c, "place", label="修道院")["ids"][0]
    z = p.send(c, "place", label="医院")["ids"][0]
    s = p.send(c, "scene", target=a, label="门外")["ids"][0]
    p.send(c, "focus", target=a)
    assert p.post(c, b, "/verify").json() == dict(receipt=receipt, retryable=False)
    assert p.post(c, dict(b, body="changed")).status_code == 409
    assert p.post(c, dict(b, generation=uid()), "/verify").status_code == 409
    assert p.post(c, dict(b, actor=uid())).status_code == 409
    assert client.get(c + "/preparation", headers=player_headers).status_code == 403
    assert client.post(c + "/preparation/verify", json=b, headers=player_headers).status_code == 403
    assert p.post(c, p.cmd(c, "arrive", target=z)).status_code == 409
    v = p.read(c)
    assert v["notes"] == [dict(id=n, body=b["body"], target=None)]
    assert v["place"] is None and v["focus"] == a and not v["sessions"]
    assert client.get(c, headers=p.h).json()["focus"] == a
    with SessionLocal() as db:
        assert db.get(HostPreparationNote, n).body == b["body"]
        assert db.get(HostState, c.split("/")[-2]).focus == a
        assert db.get(HostReceipt, (v["actor"], b["request_id"])).result == receipt
    p.send(c, "note", note_id=n, body=b["body"], target=s)
    assert p.read(c)["notes"] == [dict(id=n, body=b["body"], target=s)]
    sid = p.play(c, "start")
    p.send(c, "arrive", target=z, session_id=sid)
    p.send(c, "focus", target=s)
    p.play(c, "end", session_id=sid, plan="去修道院")
    assert p.post(c, p.cmd(c, "arrive", target=a, session_id=sid)).status_code == 409
    v = p.read(c)
    assert v["place"] == v["sessions"][0]["place"] == z and v["focus"] == s
    p.send(c, "focus", target=None)
    assert p.read(c)["focus"] is None and p.read(c)["place"] == z


def test_two_windows(prep):
    p = prep
    c, d = p.new(), p.new()
    a, z = [p.send(c, "place", label=x)["ids"][0] for x in ["修道院", "医院"]]
    b = p.cmd(c, "focus", target=a)
    cmds = [b, dict(b, request_id=uid(), target=z)]
    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(lambda x: p.post(c, x), cmds))
    assert sorted(r.status_code for r in replies) == [200, 409]
    i = next(i for i, r in enumerate(replies) if r.is_success)
    assert p.read(c)["focus"] == cmds[i]["target"]
    assert not p.post(c, cmds[1 - i], "/verify").json()["retryable"]
    assert p.post(d, p.cmd(d, "focus", target=a)).status_code == 409
    assert p.post(d, cmds[i], "/verify").status_code == 409
    assert not p.read(d)["objects"] and not p.read(d)["revision"]
    assert p.client.put(
        c.removesuffix("/hosting") + "/archive", headers=p.h, json={"archived": True}
    ).is_success
    assert not p.read(c)["writable"]
    assert p.post(c, cmds[i]).status_code == 409


def test_private_relationships_lifecycle(prep, client, player_headers, player_id):
    p = prep
    c = p.new()
    base = c.removesuffix("/hosting")
    loc = p.send(c, "place", label="港口")["ids"][0]
    scene = p.send(c, "scene", target=loc, label="清晨")["ids"][0]
    person = p.send(c, "person", label="阿洛")["ids"][0]
    p.send(c, "attitude", person=person, body="仅限主持人")
    b = p.cmd(c, "cast", target=scene, selections=[{"person": person}])
    assert p.post(c, dict(b, selections=[{"person": person}, {"person": uid()}])).status_code == 409
    assert not p.read(c)["appearances"]
    assert p.post(c, b).json()["added"] == 1
    s = p.play(c, "start")
    assert p.post(c, p.cmd(c, "meet", person=person, session_id=s)).status_code == 409
    p.send(c, "arrive", target=loc, session_id=s)
    meeting = p.cmd(c, "meet", person=person, session_id=s)
    assert p.post(c, meeting).json() == p.post(c, meeting).json()
    assert len(p.read(c)["meetings"]) == 1
    p.send(c, "meet", person=person, session_id=s)
    assert len({m["id"] for m in p.read(c)["meetings"]}) == 2
    p.send(c, "remove", target=scene, person=person)
    p.send(c, "attitude", person=person, body="热情")
    v = p.read(c)
    assert not v["appearances"] and v["meetings"][0]["attitude"] == "仅限主持人"
    p.play(c, "end", session_id=s)

    def preview(mode):
        r = client.get(c + "/impact", params={"mode": mode}, headers=p.h)
        assert r.is_success, r.text
        return {k: r.json()[k] for k in ("issued", "proof")}

    def convert(ticket):
        return client.post(base + "/convert-to-group", headers=p.h, json={"approval": ticket})

    stale = preview("convert")
    p.send(c, "note", body="秘密")
    assert convert(stale).status_code == 409
    assert convert(preview("convert")).is_success
    assert not p.read(c)["writable"] and p.post(c, b).status_code == 409
    assert client.post(base + "/invite", headers=p.h, json={"user_id": player_id}).is_success
    assert client.patch(
        base + "/members/" + player_id, headers=player_headers, json={"status": "accepted"}
    ).is_success
    assert client.get(c + "/preparation", headers=player_headers).status_code == 403
    assert "秘密" not in client.get(base, headers=player_headers).text
    assert client.request("DELETE", base, headers=p.h, json=preview("delete")).status_code == 204
    assert p.post(c, b, "/verify").status_code == 404
    with SessionLocal() as db:
        assert db.get(HostReceipt, (p.actor["actor"], b["request_id"])).result is None
        assert db.get(HostState, base.split("/")[-1]) is None


def test_rollback_on_commit_failure(prep, monkeypatch):
    from sqlalchemy.orm import Session

    p = prep
    c = p.new()
    a = p.send(c, "place", label="North")["ids"][0]
    before = p.read(c)
    b = p.cmd(c, "focus", target=a)
    original = Session.commit

    def fail(self):
        if any(isinstance(r, HostReceipt) and r.action == "prepare" for r in self.new):
            self.flush()
            raise RuntimeError("injected after flush")
        return original(self)

    with monkeypatch.context() as m:
        m.setattr(Session, "commit", fail)
        with pytest.raises(RuntimeError, match="injected"):
            p.post(c, b)
    assert p.read(c) == before
    assert p.post(c, b, "/verify").json() == dict(receipt=None, retryable=True)
    assert p.post(c, b).is_success


def test_0089_round_trip(tmp_path):
    from alembic import command
    from sqlalchemy import inspect
    from backend.models.db import init_db, _alembic_config

    path = tmp_path / "ARKHAM.db"
    engine, _ = init_db(str(path))
    with engine.begin() as db:
        command.downgrade(_alembic_config(db), "42ddf9abde05")
        assert "host_details" not in inspect(db).get_table_names()
        db.exec_driver_sql(
            "insert into users(id,username,role,is_guest) values ('owner','user','admin',0)"
        )
        db.exec_driver_sql("insert into campaigns(id,name,owner_id) values ('cid','North','owner')")
        db.exec_driver_sql(
            "insert into host_state(campaign_id,owner,revision,focus) values ('cid','owner',17,'p')"
        )
        db.exec_driver_sql(
            "insert into host_objects(campaign_id,id,kind,label,revision) values ('cid','p','place','North',1)"
        )
    engine.dispose()
    engine, _ = init_db(str(path))
    try:
        with engine.connect() as db:
            assert (
                db.exec_driver_sql("select version_num from alembic_version").scalar()
                == "42ddf9abde07"
            )
            assert db.exec_driver_sql(
                "select campaign_id,revision,focus from host_state"
            ).all() == [("cid", 17, "p")]
            assert db.exec_driver_sql("select label from host_objects").scalar() == "North"
            assert db.exec_driver_sql("select count(*) from host_preparation_notes").scalar() == 0
    finally:
        engine.dispose()


def test_manual_person_checks_unbound_sources(prep):
    p = prep
    c, other = p.new(), p.new()
    mid = uid()
    library = "/api/table/library"

    def original(doc):
        rev = p.client.get(library, headers=p.h).json()["revision"]
        return p.client.put(
            library, headers=p.h, json=dict(kind="modules", id=mid, value=doc, revision=rev)
        )

    entry = dict(id=uid(), kind="人物", name=" Raven ", text="Attitude: Neutral")
    doc = dict(
        title="港口",
        system="coc",
        entries=[entry, dict(id=uid(), kind="地点", name="Harbour", text="")],
    )
    assert original(doc).is_success
    src = p.client.get(
        "/api/campaigns/hosting/source", params=dict(kind="module", key=mid), headers=p.h
    ).json()
    link = dict(
        **p.actor,
        request_id=uid(),
        kind="module",
        source_id=mid,
        digest=src["digest"],
        page=1,
        expected_page=0,
    )
    assert p.client.post(c + "/origins", headers=p.h, json=link).is_success
    assert p.send(other, "person", label="Raven")["created"] == 1
    assert p.send(c, "person", label="Harbour")["created"] == 1
    before = p.read(c)
    candidate = next(x for x in before["candidates"] if x["kind"] == "person")
    assert candidate["object_id"] is None and not candidate["ambiguous"]
    cmd = p.cmd(c, "person", label="  rAVEn ")
    assert p.post(c, cmd).status_code == 409
    assert p.read(c) == before
    assert p.post(c, cmd, "/verify").json()["receipt"] is None
    source = candidate["source"]
    chosen = p.send(c, "person", source=source)
    again = p.send(c, "person", source=source)
    assert again["created"] == 0 and again["ids"] == chosen["ids"]
    local = p.cmd(c, "person", label="Raven")
    assert p.post(c, local).status_code == 409
    separate = dict(local, confirmed=True, request_id=uid())
    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(lambda _: p.post(c, separate), range(2)))
    assert all(r.is_success for r in replies)
    result = replies[0].json()
    assert replies[1].json() == result and result["created"] == 1
    assert result["ids"] != chosen["ids"]
    after = p.read(c)
    assert (
        len(after["objects"]) == 3
        and not after["sessions"]
        and not after["meetings"]
        and not after["appearances"]
    )
    assert next(x for x in after["objects"] if x["id"] == result["ids"][0])["source"] is None
    assert p.post(c, dict(separate, label="Changed")).status_code == 409
    assert original(None).status_code == 409
    entry["kind"] = "地点"
    assert original(doc).status_code == 409
    assert p.read(c) == after
    entry.update(kind="人物", name="渡鸦")
    assert original(doc).is_success
    renamed = p.read(c)
    assert next(x for x in renamed["objects"] if x["id"] == chosen["ids"][0])["label"] == "渡鸦"
    assert p.post(c, p.cmd(c, "person", label="渡鸦")).status_code == 409
    assert p.post(c, p.cmd(c, "person", source=source)).status_code == 409
    assert p.read(c) == renamed
