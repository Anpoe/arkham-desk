"""Real private campaigns, original entry points, and independent database reads."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4
import pytest
from fastapi import HTTPException
from sqlalchemy.orm import Session

from backend.config import SessionLocal
from backend.models import Campaign, Character, CampaignResource, CampaignFile, WikiPage
from backend.models.hosting import HostReceipt, HostState, HostRecord, HostSession
from backend.services.campaigns.upload_files import FILES_DIR
from backend.services.campaigns.user_data import purge_user_data, reassign_user_data

ROOT = "/api/campaigns"
CREATE = ROOT + "/hosting/create"
RECENT = ROOT + "/hosting/recent"


@pytest.fixture
def group(client, admin_headers):
    assert client.get("/api/table/library", headers=admin_headers).is_success
    identity = client.get(RECENT, headers=admin_headers).json()
    seed = dict(
        actor=identity["actor"],
        generation=identity["generation"],
        request_id=str(uuid4()),
        campaign={"name": "N1-" + uuid4().hex[:6]},
    )
    cid = client.post(CREATE, headers=admin_headers, json=seed).json()["campaign_id"]
    base = ROOT + "/" + cid

    def read():
        return client.get(base + "/hosting", headers=admin_headers).json()

    def act(action, revision, sid=None, **kw):
        body = dict(
            actor=seed["actor"],
            generation=seed["generation"],
            request_id=str(uuid4()),
            action=action,
            revision=revision,
            session_id=sid,
            **kw,
        )
        return client.post(base + "/hosting", headers=admin_headers, json=body)

    def preview(mode="delete"):
        r = client.get(base + "/hosting/impact", params=dict(mode=mode), headers=admin_headers)
        assert r.status_code == 200, r.text
        return r.json()

    def confirm(p, **extra):
        approval = dict(proof=p["proof"], issued=p["issued"], **extra)
        if p["mode"] == "convert":
            return client.post(
                base + "/convert-to-group", headers=admin_headers, json=dict(approval=approval)
            )
        return client.request("DELETE", base, headers=admin_headers, json=approval)

    return cid, base, seed, act, preview, confirm, read


def test_convert_privacy(group, client, admin_headers, player_headers, player_id):
    cid, base, seed, send, preview, confirm, read = group
    assert (
        client.get(base + "/hosting/impact?mode=convert", headers=player_headers).status_code == 404
    )
    earlier = preview("convert")
    sid = send("start", 0).json()["session_id"]
    assert confirm(earlier).status_code == 409
    assert preview("convert")["blocked"] == "open"
    assert confirm(preview("convert")).status_code == 409
    assert send("note", 1, sid, body="private-phrase").status_code == 200
    assert send("end", 2, sid).status_code == 200
    old = preview("convert")
    assert send("append", 3, sid, body="later").status_code == 200
    assert confirm(old).status_code == 409
    with SessionLocal() as db:
        db.add(
            WikiPage(
                campaign_id=cid, slug="test", title="Draft", body="private-wiki", visibility="group"
            )
        )
        db.add(
            CampaignResource(
                campaign_id=cid, resource_type="map", resource_id=str(uuid4()), visibility="public"
            )
        )
        db.commit()
    impact = preview("convert")
    assert len(impact["exposures"]) == 2
    assert confirm(impact).status_code == 409
    assert (
        client.post(base + "/convert-to-group", headers=admin_headers, json={}).status_code == 409
    )
    assert confirm(impact, narrow=True).status_code == 200
    assert not read()["writable"] and read()["records"][0]["body"] == "private-phrase"
    assert send("start", 4).status_code == 409
    assert client.post(CREATE, headers=admin_headers, json=seed).status_code == 409
    assert cid in client.get(RECENT, headers=admin_headers).text
    assert client.post(
        base + "/invite", headers=admin_headers, json=dict(user_id=player_id)
    ).is_success
    assert client.patch(
        base + "/members/" + player_id, headers=player_headers, json=dict(status="accepted")
    ).is_success
    assert client.get(base + "/hosting", headers=player_headers).status_code == 404
    assert cid not in client.get(RECENT, headers=player_headers).text
    for suffix in ("", "/wiki", "/resources"):
        response = client.get(base + suffix, headers=player_headers)
        assert response.status_code == 200
        assert "private-phrase" not in response.text and "private-wiki" not in response.text
    with SessionLocal() as db:
        assert db.get(Campaign, cid).wiki_pages[0].visibility == "gm"
        assert db.get(Campaign, cid).resources[0].visibility == "gm"


def test_cancel_delete_and_replay(group, client, admin_headers):
    cid, base, seed, send, preview, confirm, read = group
    before = read()
    cancelled = preview()
    assert before == read()
    sid = send("start", 0).json()["session_id"]
    assert confirm(cancelled).status_code == 409
    assert send("task", 1, sid, body="private pending").is_success
    opened = preview()
    assert opened["active"] == sid and opened["pending_tasks"] == 1
    assert confirm(opened).status_code == 409
    assert not read()["sessions"][0]["ended"]
    assert client.put(
        base + "/archive",
        headers=admin_headers,
        json=dict(archived=True, open_session=sid, play_revision=2),
    ).is_success
    assert confirm(opened, remove_open=sid).status_code == 409
    assert preview("convert")["blocked"] == "state"
    r = confirm(preview(), remove_open=sid)
    assert r.status_code == 204, r.text
    assert client.get(base + "/hosting", headers=admin_headers).status_code == 404
    recent = client.get(RECENT, headers=admin_headers).json()
    assert seed["request_id"] in recent["deleted"] and seed["campaign"]["name"] not in str(recent)
    with SessionLocal() as db:
        assert (
            not db.get(Campaign, cid)
            and not db.get(HostState, cid)
            and not db.get(HostSession, sid)
        )
        assert not db.query(HostRecord).filter_by(session_id=sid).count()
        row = db.get(HostReceipt, (seed["actor"], seed["request_id"]))
        assert (
            row.action == "deleted"
            and row.campaign_id is row.created is row.result is row.fingerprint is None
        )
    for _ in range(2):
        gone = client.post(CREATE, headers=admin_headers, json=seed)
        assert gone.status_code == 410 and seed["campaign"]["name"] not in gone.text
    fresh = {**seed, "request_id": str(uuid4())}
    assert client.post(CREATE, headers=admin_headers, json=fresh).json()["campaign_id"] != cid
    with SessionLocal() as db:
        assert db.query(Campaign).filter_by(name=seed["campaign"]["name"]).count() == 1


def test_upload_and_atomic_failure(group, client, admin_headers, monkeypatch):
    cid, base, seed, send, preview, confirm, read = group
    stale = preview()

    def upload(name):
        r = client.post(
            base + "/files",
            headers=admin_headers,
            files={"file": (name, b"original", "text/plain")},
        )
        assert r.status_code == 201, r.text
        return r.json()["resource_id"]

    fid = upload("original.txt")
    shared = upload("shared.txt")
    assert confirm(stale).status_code == 409
    impact = preview()
    with SessionLocal() as db:
        a = db.get(CampaignFile, fid)
        b = db.get(CampaignFile, shared)
        path = Path(FILES_DIR) / a.stored_path
        shared_path = Path(FILES_DIR) / b.stored_path
        other = Campaign(owner_id=seed["actor"], name="other")
        db.add(other)
        db.flush()
        otherid = other.id
        db.add(
            CampaignFile(
                campaign_id=otherid, filename="second.txt", stored_path=b.stored_path, size_bytes=8
            )
        )
        ch = Character(
            user_id=seed["actor"],
            campaign_id=cid,
            schema_ref="independent",
            name="keep",
            gm_can_edit=True,
        )
        db.add(ch)
        db.commit()
        character = ch.id
    assert confirm(impact).status_code == 409
    assert preview("convert")["blocked"] == "sheets"
    assert client.delete(ROOT + "/" + otherid, headers=admin_headers).status_code == 409
    with SessionLocal() as db:
        link = db.query(CampaignResource).filter_by(campaign_id=cid, resource_id=fid).one()
        link_id = link.id
    assert client.delete(base + "/resources/" + link_id, headers=admin_headers).status_code == 204
    with SessionLocal() as db:
        assert db.get(CampaignFile, fid) and not db.get(CampaignResource, link_id)
    assert path.is_file() and shared_path.is_file()
    with SessionLocal() as db:
        external = WikiPage(
            campaign_id=otherid, title="reference", slug="attachment", body="file:" + fid
        )
        db.add(external)
        db.commit()
        wiki_id = external.id
    blocked = preview()
    assert blocked["blocked"] == "files" and confirm(blocked).status_code == 409
    with SessionLocal() as db:
        db.get(WikiPage, wiki_id).body = "reviewed"
        db.commit()
    checked = preview()
    assert checked["shared"] == 1 and checked["uploads"] == 1

    def crash(db):
        db.flush()
        raise RuntimeError("failure before commit")

    with monkeypatch.context() as patch:
        patch.setattr(Session, "commit", crash)
        with pytest.raises(RuntimeError, match="before commit"):
            confirm(checked)
    assert path.read_bytes() == shared_path.read_bytes() == b"original"
    assert read()["campaign_id"] == cid
    assert client.post(CREATE, headers=admin_headers, json=seed).json()["campaign_id"] == cid
    assert confirm(preview()).status_code == 204
    assert not path.exists() and shared_path.read_bytes() == b"original"
    with SessionLocal() as db:
        assert db.get(Campaign, otherid) and db.get(WikiPage, wiki_id)
        assert (
            db.get(Character, character).campaign_id is None
            and not db.get(Character, character).gm_can_edit
        )


def test_owner_protected_and_race(group, player_id):
    cid, base, seed, send, preview, confirm, read = group
    for fn, extra in [(purge_user_data, ()), (reassign_user_data, (player_id,))]:
        with SessionLocal() as db, pytest.raises(HTTPException) as e:
            fn(db, seed["actor"], *extra)
        assert e.value.status_code == 409
    snap = preview("convert")
    with ThreadPoolExecutor(2) as pool:
        play = pool.submit(send, "start", 0)
        convert = pool.submit(confirm, snap)
    assert sorted([play.result().status_code, convert.result().status_code]) == [200, 409]
    data = read()
    assert data["writable"] == bool(data["sessions"])


def test_bound_preview_and_archive(group, client, admin_headers, player_id, monkeypatch):
    cid, base, seed, send, preview, confirm, read = group
    sid = send("start", 0).json()["session_id"]
    assert (
        client.put(base + "/archive", headers=admin_headers, json={"archived": True}).status_code
        == 409
    )
    ack = {"archived": True, "open_session": sid, "play_revision": 1}
    assert client.put(base + "/archive", headers=admin_headers, json=ack).is_success
    assert not read()["writable"] and send("end", 2, sid).status_code == 409
    assert client.put(base + "/archive", headers=admin_headers, json={"archived": False}).is_success
    assert read()["sessions"][0]["id"] == sid
    assert client.put(base + "/archive", headers=admin_headers, json=ack).status_code == 409
    assert send("end", 3, sid).is_success
    snap = preview()
    assert confirm({**snap, "mode": "convert"}).status_code == 409
    with monkeypatch.context() as patch:
        patch.setattr(
            "backend.services.campaigns.lifecycle.time.time", lambda: snap["issued"] + 302
        )
        assert confirm(snap).status_code == 409
    with SessionLocal() as db:
        db.get(Campaign, cid).owner_id = player_id
        db.commit()
    try:
        assert confirm(snap).status_code == 403
        assert client.get(base + "/hosting", headers=admin_headers).status_code == 404
        assert cid not in client.get(RECENT, headers=admin_headers).text
    finally:
        with SessionLocal() as db:
            db.get(Campaign, cid).owner_id = seed["actor"]
            db.commit()


def test_delete_races_start(group):
    cid, base, seed, send, preview, confirm, read = group
    checked = preview()
    with ThreadPoolExecutor(2) as pool:
        start = pool.submit(send, "start", 0)
        delete = pool.submit(confirm, checked)
    outcome = (start.result().status_code, delete.result().status_code)
    assert outcome in {(200, 409), (404, 204)}
    with SessionLocal() as db:
        assert db.query(HostSession).filter_by(campaign_id=cid).count() == int(
            outcome == (200, 409)
        )
        assert (db.get(Campaign, cid) is None) == (outcome == (404, 204))


def test_cleanup_identity(group, client, admin_headers, monkeypatch):
    cid, base, seed, send, preview, confirm, read = group
    rid = client.post(
        base + "/files",
        headers=admin_headers,
        files={"file": ("delayed.txt", b"before", "text/plain")},
    ).json()["resource_id"]
    with SessionLocal() as db:
        path = Path(FILES_DIR) / db.get(CampaignFile, rid).stored_path
    old = Path.unlink

    def busy(p, *args, **kwargs):
        if p == path:
            raise PermissionError("busy")
        return old(p, *args, **kwargs)

    with monkeypatch.context() as m:
        m.setattr(Path, "unlink", busy)
        assert confirm(preview()).status_code == 204
    queue = ROOT + "/hosting/cleanup"
    jobs = client.get(queue, headers=admin_headers).json()
    assert len(jobs) == 1 and jobs[0]["state"] == "pending" and path.exists()
    path.write_bytes(b"replacement")
    assert (
        client.post(queue + "/" + jobs[0]["id"], headers=admin_headers).json()["state"] == "blocked"
    )
    assert path.read_bytes() == b"replacement"
