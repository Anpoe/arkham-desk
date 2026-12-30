"""Offline tests with real desktop migrations and a WAL writer."""

from contextlib import closing
import sqlite3
from uuid import uuid4

import pytest

from backend.models.db import init_db
from desktop import paired_backup as backup


@pytest.fixture
def profile(tmp_path):
    root = tmp_path / "profile"
    (root / "data").mkdir(parents=True)
    (root / "library").mkdir()
    (root / "library" / "source.txt").write_text("original", encoding="utf8")
    file = root / "data" / "ARKHAM.db"
    init_db(str(file))
    return root, file


def test_wal_and_recovery(profile, tmp_path):
    root, file = profile
    owner = str(uuid4())
    earlier = tmp_path / "earlier"
    current = tmp_path / "current"
    target = tmp_path / "restored"
    with closing(sqlite3.connect(file)) as db:
        db.execute("pragma journal_mode=wal")
        db.execute("pragma wal_autocheckpoint=0")
        db.execute(
            "insert into users(id,username,role,hashed_password,is_guest) values (?,'test','admin','before',0)",
            (owner,),
        )
        db.commit()
        assert file.with_name(file.name + "-wal").stat().st_size > 0
        pin = backup.pack(root, earlier, stopped=True, table="never")
        with backup.reading(earlier / "data" / file.name) as check:
            assert check.execute("select id from users").fetchall() == [(owner,)]
        db.execute("update users set hashed_password='reviewed'")
        with pytest.raises(sqlite3.OperationalError, match="locked"):
            backup.pack(root, current, stopped=True, table="never")
        assert not current.exists()
        db.commit()
        authority = backup.pack(root, current, stopped=True, table="never")

    def restore(users):
        return backup.restore(
            earlier, pin, target, authority=current, authority_pin=authority, approved=users
        )

    with pytest.raises(backup.Refused):
        restore([])
    assert not target.exists()
    epoch = restore([owner])
    assert backup.verify(earlier, pin)["identity"]["source"] != epoch
    assert not (earlier / "data" / "secret_key").exists()
    with backup.reading(target / "data" / file.name) as check:
        assert check.execute("select hashed_password from users").fetchall() == [("reviewed",)]
    with pytest.raises(backup.Refused):
        restore([owner])


def test_missing_or_mixed_files_never_publish(profile, tmp_path):
    root, file = profile
    out = tmp_path / "backup"
    for stopped, table in ((False, "never"), (True, "present")):
        with pytest.raises(backup.Refused):
            backup.pack(root, out, stopped=stopped, table=table)
        assert not out.exists()
    pin = backup.pack(root, out, stopped=True, table="never")
    (out / "library" / "source.txt").write_text("changed", encoding="utf8")
    with pytest.raises(backup.Refused):
        backup.verify(out, pin)
    file.with_name("grimoire.db").touch()
    with pytest.raises(backup.Refused):
        backup.pack(root, tmp_path / "mixed", stopped=True, table="never")


def test_downgrade_refuses_before_dropping_any_tables(profile):
    from alembic import command
    from sqlalchemy import create_engine, inspect
    from backend.models.db import _alembic_config

    _, file = profile
    engine = create_engine(f"sqlite:///{file}")
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "insert into users(id,username,role,is_guest) values ('owner','test','admin',0)"
        )
        conn.exec_driver_sql(
            "insert into campaigns(id,name,owner_id) values ('campaign','test','owner')"
        )
        conn.exec_driver_sql(
            "insert into host_state(campaign_id,owner,revision) values ('campaign','owner',0)"
        )
    try:
        with engine.connect() as conn:
            names = inspect(conn).get_table_names()
            with pytest.raises(RuntimeError, match="Retain private records"):
                command.downgrade(_alembic_config(conn), "38b6c102d3ea")
            assert names == inspect(conn).get_table_names()
            assert conn.exec_driver_sql("select campaign_id from host_state").scalar() == "campaign"
    finally:
        engine.dispose()
