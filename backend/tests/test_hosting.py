"""Private hosting tests. No live filesystem or external services."""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from backend.config import SessionLocal
from backend.models import Campaign
from backend.models.hosting import HostReceipt, HostState

ROOT = "/api/campaigns"
RECENT = ROOT + "/hosting/recent"
CREATE = ROOT + "/hosting/create"


@pytest.fixture
def seed(client, admin_headers):
    ctx = client.get(RECENT, headers=admin_headers).json()
    return dict(
        actor=ctx["actor"],
        generation=ctx["generation"],
        request_id=str(uuid4()),
        campaign={"name": "雾港-" + uuid4().hex[:8]},
    )


def test_one_creation(client, admin_headers, player_headers, gm_headers, seed):
    def send(body):
        return client.post(CREATE, headers=admin_headers, json=body)

    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(send, [seed, seed]))
    assert [x.status_code for x in replies] == [200, 200]
    assert replies[0].json() == replies[1].json()
    cid = replies[0].json()["campaign_id"]
    name = seed["campaign"]["name"]
    with SessionLocal() as db:
        assert (
            db.scalar(select(func.count()).select_from(Campaign).where(Campaign.name == name)) == 1
        )
        assert db.query(HostReceipt).filter_by(campaign_id=cid).count() == 1
        assert db.get(HostState, cid).revision == 0
    assert send({**seed, "campaign": {"name": "changed"}}).status_code == 409
    assert send({**seed, "generation": str(uuid4())}).status_code == 409
    assert send({**seed, "actor": "another"}).status_code == 409
    assert send({**seed, "request_id": str(uuid4())}).json()["campaign_id"] != cid
    for other in (player_headers, gm_headers):
        assert client.post(CREATE, json=seed, headers=other).status_code == 403
        assert cid not in client.get(RECENT, headers=other).text
    url = f"{ROOT}/{cid}"
    assert client.post(url + "/convert-to-group", headers=admin_headers, json={}).status_code == 409
    assert client.delete(url, headers=admin_headers).status_code == 409
    assert (
        client.put(url + "/archive", headers=admin_headers, json={"archived": True}).status_code
        == 200
    )
    assert send(seed).status_code == 409
    assert client.delete(url, headers=admin_headers).status_code == 409
    assert cid in client.get(RECENT, headers=admin_headers).text


def test_failed_commit_leaves_no_campaign(client, admin_headers, seed, monkeypatch):
    import backend.routers.campaigns.hosting as router

    real = router.stage_campaign

    def fail(*args):
        real(*args)
        raise RuntimeError("simulated failure after flush")

    with monkeypatch.context() as patch:
        patch.setattr(router, "stage_campaign", fail)
        with pytest.raises(RuntimeError, match="simulated failure"):
            client.post(CREATE, headers=admin_headers, json=seed)
    with SessionLocal() as db:
        assert not db.query(Campaign).filter_by(name=seed["campaign"]["name"]).count()
        assert not db.query(HostReceipt).filter_by(request_id=seed["request_id"]).count()
    assert client.post(CREATE, headers=admin_headers, json=seed).status_code == 200


@pytest.fixture
def play(client, admin_headers, seed):
    cid = client.post(CREATE, json=seed, headers=admin_headers).json()["campaign_id"]
    path = ROOT + "/" + cid + "/hosting"

    def submit(action, rev, sid=None, **fields):
        data = dict(
            actor=seed["actor"],
            generation=seed["generation"],
            request_id=str(uuid4()),
            action=action,
            revision=rev,
            session_id=sid,
            **fields,
        )
        return client.post(path, headers=admin_headers, json=data)

    return path, submit, lambda: client.get(path, headers=admin_headers).json()


def test_two_sessions(play):
    path, send, read = play
    a = send("start", 0).json()
    first = a["session_id"]
    assert send("end", 1, first).status_code == 200
    assert send("end", 1, first).status_code == 409
    second = send("start", 2).json()["session_id"]
    assert send("note", 3, second, body="一句").status_code == 200
    assert send("end", 4, second).status_code == 200
    data = read()
    assert [(s["number"], s["id"]) for s in data["sessions"]] == [(1, first), (2, second)]
    assert [r["session_id"] for r in data["records"]] == [second]
    assert len(data["receipts"]) == 5
    assert all(s["ended"] for s in data["sessions"])


def test_concurrent_and_late(play, client, player_headers, admin_headers, seed):
    path, send, read = play
    assert client.get(path, headers=player_headers).status_code == 404
    with ThreadPoolExecutor(2) as pool:
        starts = list(pool.map(lambda _: send("start", 0).json(), range(2)))
    assert starts[0] == starts[1]
    sid = starts[0]["session_id"]
    task = send("task", 1, sid, body="送信").json()["record_id"]
    with ThreadPoolExecutor(2) as pool:
        ends = list(pool.map(lambda n: send("end", 2, sid, body=str(n)), range(2)))
    assert sorted(r.status_code for r in ends) == [200, 409]
    assert len(read()["sessions"]) == 1
    assert send("note", 3, sid, body="迟交").status_code == 409
    s2 = send("start", 3).json()["session_id"]
    assert send("note", 4, sid, body="迟交").status_code == 409
    assert send("append", 4, sid, body="迟交", occurred="2026-12-25T04:00:00Z").status_code == 200
    assert send("complete", 5, s2, record_id=task).status_code == 200
    assert send("complete", 6, s2, record_id=task).status_code == 409
    data = read()
    assert not data["sessions"][1]["ended"] and data["records"][1]["session_id"] == sid
    assert data["records"][1]["occurred"] != data["records"][1]["recorded"]
    assert data["records"][0]["completed_in"] == s2 and data["place"] is None
    assert len([r for r in data["receipts"] if r["action"] == "end"]) == 1
    assert (
        client.post(path[:-8] + "/convert-to-group", json={}, headers=admin_headers).status_code
        == 409
    )
    assert client.delete(path[:-8], headers=admin_headers).status_code == 409
    assert (
        client.put(
            path[:-8] + "/archive", json=dict(archived=True), headers=admin_headers
        ).status_code
        == 409
    )
    for archived in (True, False):
        assert (
            client.put(
                path[:-8] + "/archive",
                json=dict(archived=archived, open_session=s2, play_revision=6),
                headers=admin_headers,
            ).status_code
            == 200
        )
        assert read()["writable"] != archived
        if archived:
            assert send("end", 6, s2).status_code == 409
    assert read()["sessions"][1]["id"] == s2 and read()["sessions"][1]["ended"] is None


def test_open_alias_is_bound_even_after_ending(play, client, admin_headers, seed):
    path, send, read = play
    opening = send("start", 0).json()
    second = dict(
        actor=seed["actor"],
        generation=seed["generation"],
        request_id=str(uuid4()),
        revision=0,
        action="start",
    )

    def post(data):
        return client.post(path, json=data, headers=admin_headers)

    assert post(second).json() == opening
    assert send("end", 1, opening["session_id"]).status_code == 200
    assert post(second).json() == opening
    assert post({**second, "revision": 2}).status_code == 409
    assert len(read()["sessions"]) == 1 and len(read()["receipts"]) == 2


def test_failed_end_and_repeat_notes(play, monkeypatch):
    from sqlalchemy.orm import Session

    _, send, read = play
    sid = send("start", 0).json()["session_id"]
    for rev in (1, 2):
        assert send("note", rev, sid, body="同一句").status_code == 200

    def fail(db):
        db.flush()
        raise RuntimeError("simulated commit failure")

    with monkeypatch.context() as patch:
        patch.setattr(Session, "commit", fail)
        with pytest.raises(RuntimeError, match="simulated commit failure"):
            send("end", 3, sid, body="未保存")
    saved = read()
    assert len(saved["records"]) == 2 and saved["revision"] == 3
    assert not saved["sessions"][0]["ended"] and not saved["sessions"][0]["summary"]
    assert send("end", 3, sid, body="重试").status_code == 200
