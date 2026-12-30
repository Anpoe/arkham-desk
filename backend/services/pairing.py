"""Desktop library binding. A probe must not create either database."""

from contextlib import closing
from pathlib import Path
import os
import sqlite3
from uuid import uuid4


class Unverified(Exception):
    pass


def path_for(main):
    return Path(main).absolute().with_name("table.sqlite3")


def empty(path):
    return not any(
        os.path.lexists(str(path) + suffix) for suffix in ("", "-journal", "-wal", "-shm")
    )


def initialize(engine, main):
    if not empty(path_for(main)):
        return
    with engine.begin() as conn:
        conn.exec_driver_sql("insert into host_pair values(1,?,0)", (str(uuid4()),))


def existing(path, pair):
    if not pair:
        raise Unverified("unknown")
    token, used = pair
    if not used:
        if not empty(path):
            raise Unverified("unexpected")
        return None
    if path.is_symlink() or not path.is_file():
        raise Unverified("missing")
    db = sqlite3.connect(
        path.resolve().as_uri() + "?mode=rw", uri=True, timeout=1, check_same_thread=False
    )
    try:
        if db.execute("select token from pair_identity").fetchall() != [(token,)]:
            raise Unverified("different")
        db.execute("select owner,kind,id,body from library limit 0")
        return db
    except BaseException:
        db.close()
        raise


def open_library(main, create):
    path = path_for(main)
    if not Path(main).is_file():
        raise Unverified("unknown")
    with (
        closing(
            sqlite3.connect(Path(main).resolve().as_uri() + "?mode=rw", uri=True, timeout=5)
        ) as control,
        control,
    ):
        sql = "select token,used from host_pair where id=1"
        pair = control.execute(sql).fetchone()
        # For a first write, wait for the creator before inspecting the file.
        # Its pair marker is committed only after the secondary schema exists.
        if not create or not pair or pair[1]:
            return existing(path, pair)
        control.execute("begin immediate")
        pair = control.execute(sql).fetchone()
        store = existing(path, pair)
        if store is not None:
            return store
        # A crash before commit leaves an unexpected file. Never silently adopt it.
        with path.open("xb"):
            pass
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("pragma journal_mode=WAL")
            db.execute("begin immediate")
            db.execute(
                "create table library(owner TEXT, kind TEXT, id TEXT, body TEXT, PRIMARY KEY(owner, kind, id))"
            )
            db.execute("create table managed_art(id TEXT PRIMARY KEY,owner TEXT,digest TEXT)")
            db.execute("create table revisions(owner TEXT PRIMARY KEY, rev INTEGER)")
            db.execute("create table pair_identity(token TEXT PRIMARY KEY)")
            db.execute("insert into pair_identity values(?)", (pair[0],))
        control.execute("update host_pair set used=1 where id=1")
        control.commit()
        return existing(path, (pair[0], 1))
