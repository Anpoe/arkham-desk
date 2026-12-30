import hashlib
from uuid import uuid4
from contextlib import closing
from backend.config import SessionLocal
from backend.models import Campaign, CampaignResource, Book, GenericMap
from backend.routers.table_data import connect
from backend.services.library_fs.paths import library_root
from backend.services.library_fs.deletes import unindex_path
from backend.services.library_fs.constants import LibraryFSError
from backend.tests.conftest import make_game_system, make_book, make_map


def test_sources(client, admin_headers, player_id, player_headers):
    suffix = uuid4().hex

    def original(key):
        p = library_root() / key
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"original")
        return dict(filename=p.name, relative_path=key, filepath=str(p))

    b = make_book(make_game_system().id, **original(f"books/{suffix}/one.pdf"))
    m = make_map(**original(f"maps/备团/{suffix}/one.png"))
    u = client.get("/api/auth/me", headers=admin_headers).json()["id"]
    with SessionLocal() as db:
        a = Campaign(name="secretA", owner_id=u)
        z = Campaign(name="secretB", owner_id=player_id)
        db.add_all([a, z])
        db.flush()
        ids = [a.id, z.id]
        for group in ids:
            for k, i in [("book", b.id), ("map", m.id)]:
                db.add(
                    CampaignResource(
                        campaign_id=group, resource_type=k, resource_id=i, visibility="gm"
                    )
                )
        db.commit()

    def check():
        with SessionLocal() as db:
            return [
                bool(db.get(Book, b.id)),
                bool(db.get(GenericMap, m.id)),
                db.query(CampaignResource).filter(CampaignResource.campaign_id.in_(ids)).count(),
                (library_root() / b.relative_path).exists(),
                (library_root() / m.relative_path).exists(),
            ]

    before = check()
    assert "secretA" not in client.get("/api/campaigns/" + ids[0], headers=player_headers).text
    with closing(connect()) as store, store:
        store.execute(
            "INSERT INTO managed_art VALUES (?,?,?)",
            (m.id, u, hashlib.sha256(b"original").hexdigest()),
        )
    # The real cleanup checkbox on a saved module, with the old writer's document.
    import json

    module = str(uuid4())
    with closing(connect()) as store, store:
        store.execute(
            "insert into library values (?, 'modules', ?, ?)",
            (u, module, json.dumps({"id": module, "assets": [{"id": m.id}]})),
        )
    route = "/api/table/library"
    rev = client.get(route, headers=admin_headers).json()["revision"]
    assert client.put(
        route,
        headers=admin_headers,
        json=dict(kind="modules", id=module, revision=rev, value=None, cleanup=True),
    ).is_success
    assert before == check() and module not in client.get(route, headers=admin_headers).text
    assert (
        client.post(
            "/api/table/media/delete", json={"id": m.id}, headers=player_headers
        ).status_code
        == 403
    )
    from backend.routers.table_media import recycle_art

    with closing(connect()) as store, store:
        recycle_art(store, u, {"assets": [{"id": m.id}]})
    recycled = check()
    r = client.post("/api/table/media/delete", json={"id": m.id}, headers=admin_headers)
    direct = check()
    with SessionLocal() as db:
        try:
            unindex_path(db, "books/" + suffix)
        except LibraryFSError:
            db.rollback()
    print("before,recycle,direct,status,folder", before, recycled, direct, r.status_code, check())
    assert before == recycled == direct == check() and r.status_code == 409

    with SessionLocal() as db:
        links = db.query(CampaignResource).filter_by(campaign_id=ids[0]).all()
        for x in links:
            assert (
                client.delete(
                    f"/api/campaigns/{ids[0]}/resources/{x.id}", headers=admin_headers
                ).status_code
                == 204
            )
    assert check() == [True, True, 2, True, True]
    with SessionLocal() as db:
        db.query(CampaignResource).filter_by(campaign_id=ids[1]).delete()
        db.commit()
        try:
            unindex_path(db, "books/" + suffix)
        except LibraryFSError:
            db.rollback()
    assert check() == [True, True, 0, True, True]
    free = make_book(make_game_system().id, **original(f"books/free-{suffix}/free.pdf"))
    with SessionLocal() as db:
        unindex_path(db, free.relative_path)
        assert not db.get(Book, free.id) and (library_root() / free.relative_path).exists()
    print("history,free", check(), (library_root() / free.relative_path).exists())


def test_writer_and_missing(client, monkeypatch, tmp_path):
    from backend.config import paths
    from backend.services.library_fs.protection import protect
    from sqlalchemy import text
    import sqlite3
    import pytest

    with closing(connect()):
        pass
    b = make_book(make_game_system().id)
    with SessionLocal() as db, SessionLocal() as race:
        protect(db, Book, [b.id])
        race.execute(text("PRAGMA busy_timeout=50"))
        from sqlalchemy.exc import OperationalError

        with pytest.raises(OperationalError):
            race.execute(text("BEGIN IMMEDIATE"))
        race.rollback()
        race.execute(text("PRAGMA busy_timeout=5000"))
        with closing(connect()) as store:
            store.execute("PRAGMA busy_timeout=50")
            with pytest.raises(sqlite3.OperationalError):
                store.execute("BEGIN IMMEDIATE")
        db.rollback()
        monkeypatch.setattr(paths, "DB_PATH", str(tmp_path / "lost.db"))
        with pytest.raises(LibraryFSError):
            protect(db, Book, [b.id])
        assert not (tmp_path / "table.sqlite3").exists()


def test_wiki_embed_parent_and_bulk(client, gm_headers, admin_headers):
    from backend.tests.test_wiki_map_copies import (
        _campaign,
        _page,
        _map_page,
        _link,
        _get,
        png_bytes,
    )
    from backend.services.library_fs.deletes import delete_path
    from backend.services.library_cleanup import do_cleanup
    import pytest
    from backend.models import WikiPage

    with closing(connect()):
        pass
    cid = _campaign(client, gm_headers)
    sub = uuid4().hex
    folder = library_root() / "maps" / sub
    folder.mkdir(parents=True)
    path = folder / "coast.png"
    path.write_bytes(png_bytes())
    m = make_map(filepath=str(path), filename=path.name, relative_path=f"maps/{sub}/coast.png")
    note = _page(client, gm_headers, cid, title="Embed", body=f"[[map:{m.id}]]")
    with SessionLocal() as db:
        with pytest.raises(LibraryFSError):
            delete_path(db, "maps/" + sub, confirm_name=sub)
        db.rollback()
    assert (
        path.read_bytes() == png_bytes()
        and m.id in _get(client, gm_headers, cid, note["id"])["body"]
    )
    _link(client, gm_headers, cid, m)
    page = _map_page(client, gm_headers, cid, m.id)
    from backend.services.app_settings import set_raw
    from backend.services.library_fs.deletes import delete_record

    with SessionLocal() as db:
        set_raw(db, "campaign_uploads_disabled", "true")
        db.commit()
        try:
            with pytest.raises(LibraryFSError):
                delete_record(db, GenericMap, db.get(GenericMap, m.id))
            assert db.get(WikiPage, page["id"]).map_id == m.id and path.read_bytes() == png_bytes()
        finally:
            set_raw(db, "campaign_uploads_disabled", "false")
            db.commit()
    preview = client.get(
        "/api/files/campaign-map-copies", params={"path": m.relative_path}, headers=admin_headers
    )
    assert preview.status_code == 200 and cid not in preview.text
    with closing(connect()) as store, store:
        import json

        raw = folder / "未收录.pdf"
        raw.write_bytes(b"original")
        key = str(uuid4())
        store.execute(
            "INSERT INTO library VALUES (?, 'modules', ?, ?)",
            (str(uuid4()), key, json.dumps(dict(path=raw.relative_to(library_root()).as_posix()))),
        )
    with SessionLocal() as db:
        with pytest.raises(LibraryFSError):
            delete_path(db, raw.relative_to(library_root()).as_posix())
        db.rollback()
        assert raw.is_file()
    with SessionLocal() as db:
        db.query(CampaignResource).filter_by(resource_id=m.id).delete()
        db.get(WikiPage, note["id"]).body = ""
        db.commit()
        with pytest.raises(LibraryFSError):
            delete_path(db, m.relative_path)
        db.rollback()
        assert path.exists()
        path.unlink()
        do_cleanup(db)
        assert db.get(GenericMap, m.id) and db.get(WikiPage, page["id"]).map_id == m.id


def test_necessary_book(client, admin_headers, player_headers):
    root = "/api/campaigns"
    ctx = client.get(root + "/hosting/recent", headers=admin_headers).json()

    def request():
        return dict(actor=ctx["actor"], generation=ctx["generation"], request_id=str(uuid4()))

    path = library_root() / "books" / (uuid4().hex + ".pdf")
    path.parent.mkdir(parents=True, exist_ok=True)
    import pymupdf

    with pymupdf.open() as pdf:
        pdf.new_page()
        pdf.save(path)
    contents = path.read_bytes()
    b = make_book(
        make_game_system().id,
        filename=path.name,
        filepath=str(path),
        relative_path="books/" + path.name,
        page_count=1,
    )
    op = dict(
        **request(),
        kind="book",
        source_id=b.id,
        digest=hashlib.sha256(contents).hexdigest(),
        page=1,
    )

    cid = client.post(
        root + "/hosting/create",
        headers=admin_headers,
        json=dict(
            **request(),
            campaign={"name": "one"},
            required_books=[{"source_id": b.id, "digest": op["digest"], "page": 1}],
        ),
    ).json()["campaign_id"]
    base = root + "/" + cid + "/hosting"

    def add(body):
        return client.post(base + "/origins", headers=admin_headers, json=body)

    opening = dict(**request(), action="start", revision=0)
    assert client.post(base, headers=admin_headers, json=opening).status_code == 409
    assert client.get(base, headers=admin_headers).json()["missing_books"][0]["source_id"] == b.id
    assert (
        client.get(base + "/impact?mode=convert", headers=admin_headers).json()["blocked"]
        == "needsBooks"
    )
    assert add(op).is_success and add(op).is_success
    assert not client.get(base + "/origins", headers=player_headers).is_success
    start = dict(**request(), action="start", revision=1)
    path.unlink()
    assert client.post(base, headers=admin_headers, json=start).status_code == 409
    path.write_bytes(b"different")
    assert client.get(base + "/origins", headers=admin_headers).json() == []
    assert client.post(base, headers=admin_headers, json=start).status_code == 409
    assert client.get(base, headers=admin_headers).json()["sessions"] == []
    path.write_bytes(contents)
    assert client.post(base, headers=admin_headers, json=start).is_success
    with SessionLocal() as db:
        assert db.query(CampaignResource).filter_by(campaign_id=cid).count() == 1


def test_modules_and_lifecycle(client, admin_headers, player_headers):
    root = "/api/campaigns"
    ctx = client.get(root + "/hosting/recent", headers=admin_headers).json()

    def req():
        return dict(actor=ctx["actor"], generation=ctx["generation"], request_id=str(uuid4()))

    def post(url, payload):
        return client.post(url, headers=admin_headers, json=payload)

    def create():
        return (
            root
            + "/"
            + post(root + "/hosting/create", dict(**req(), campaign={"name": "dupe"})).json()[
                "campaign_id"
            ]
        )

    a, b = create(), create()
    key = str(uuid4())
    change = dict(kind="modules", id=key, value=dict(title="private book", entries=[]))
    table = "/api/table/library"
    current = client.get(table, headers=admin_headers).json()["revision"]
    assert client.put(
        table, headers=admin_headers, json=dict(**change, revision=current)
    ).is_success
    source = root + "/hosting/source?kind=module&key=" + key
    assert "private book" not in client.get(source, headers=player_headers).text
    digest = client.get(source, headers=admin_headers).json()["digest"]

    def link(**kw):
        return dict(**req(), digest=digest, kind="module", source_id=key, **kw)

    def view(base):
        return client.get(base + "/hosting", headers=admin_headers).json()

    def attached(base):
        return client.get(base + "/hosting/origins", headers=admin_headers).json()

    url = "/hosting/origins"
    first = link()
    assert post(a + url, first).is_success and post(b + url, link()).is_success
    assert len(client.get(source, headers=admin_headers).json()["used_by"]) == 2
    assert not view(a)["sessions"] and not view(b)["sessions"]
    assert post(a + url, link(detach_revision=0)).status_code == 409
    detach = link(detach_revision=view(a)["revision"])
    assert post(a + url, detach).is_success and not attached(a) and attached(b)
    assert post(a + url, first).is_success and not attached(a)
    assert post(a + url, link()).is_success and attached(a) == attached(b)
    assert post(a + url, detach).is_success and attached(a)
    sid = post(a + "/hosting", dict(**req(), revision=view(a)["revision"], action="start")).json()[
        "session_id"
    ]
    assert post(
        a + "/hosting",
        dict(**req(), revision=view(a)["revision"], action="note", body="A", session_id=sid),
    ).is_success
    assert not view(b)["sessions"]

    def approval(base, mode):
        p = client.get(base + "/hosting/impact?mode=" + mode, headers=admin_headers).json()
        return dict(proof=p["proof"], issued=p["issued"])

    snap = approval(b, "convert")
    assert post(b + "/convert-to-group", dict(approval=snap)).is_success
    assert post(b + url, link()).status_code == 409
    delete = dict(**approval(a, "delete"), remove_open=sid)
    assert client.request("DELETE", a, headers=admin_headers, json=delete).status_code == 204
    assert not post(a + url, first).is_success
    assert len(attached(b)) == 1 and not client.get(source, headers=admin_headers).json()["used_by"]


def test_original_history_preserves_identity_and_past_media():
    import sqlite3
    import json
    import pytest
    from backend.module_history import record, verified, references, checksum

    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("create table library(owner,kind,id,body)")
        db.execute("create table revisions(owner,rev)")
        db.execute("insert into revisions values('owner',3)")

        def make(name, key="one", path=None):
            return json.dumps(
                dict(
                    id="book",
                    entries=[
                        dict(id=key, name=name, kind="人物"),
                        dict(id="place", name="同名", kind="地点"),
                    ],
                    path=path,
                )
            )

        old = make("同名", path="maps/港口.png")
        db.execute("insert into library values('owner','modules','book',?)", (old,))
        pin = checksum(old)
        second = make("修订")
        record(db, "owner", "book", 1, second, [(pin, 1)])
        db.execute("update library set body=?", (second,))
        assert references(db, "maps/港口.png")
        assert verified(db, "owner", "book", second, pin, 1)
        assert not verified(db, "other", "book", second, pin, 1)
        with pytest.raises(ValueError):
            record(db, "owner", "book", 2, make("修订", "other"), [(pin, 1)])
        third = make("新版")
        record(db, "owner", "book", 2, third, [(pin, 1)])
        assert verified(db, "owner", "book", third, pin, 1)
        db.execute("delete from module_history where rev=2")
        assert not verified(db, "owner", "book", third, pin, 1)


def test_explicit_prep_file_removal(client, admin_headers):
    import json
    from backend.tests.conftest import make_token
    from backend.models import Token

    owner = client.get("/api/auth/me", headers=admin_headers).json()["id"]
    key = str(uuid4())
    relative = f"tokens/{key}.png"
    path = library_root() / relative
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_bytes(b"test token")
    item = make_token(filename=path.name, relative_path=relative, filepath=str(path))
    route = "/api/table/media/delete"
    data = dict(kind="token", id=item.id)
    assert client.post(route, headers=admin_headers, json=data).status_code == 409
    assert path.exists()
    data["deleteSource"] = True
    with closing(connect()) as store, store:
        store.execute("insert into library values (?, 'modules', ?, ?)",
                      (owner, key, json.dumps({"scenePlans": [{"units": [{"token": "token:" + item.id}]}]})))
    assert client.post(route, headers=admin_headers, json=data).status_code == 409
    assert path.exists()
    with closing(connect()) as store, store:
        store.execute("delete from library where owner=? and id=?", (owner, key))
    response = client.post(route, headers=admin_headers, json=data)
    assert response.is_success and response.json()["deletedSource"], response.text
    assert not path.exists()
    with SessionLocal() as db:
        assert db.get(Token, item.id) is None
