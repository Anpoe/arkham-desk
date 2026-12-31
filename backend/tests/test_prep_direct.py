"""Tests for direct MCP 'AI 解析' bridge (backend/services/prep_direct.py)."""

from __future__ import annotations

import asyncio
from contextlib import closing
import json
import sqlite3
from uuid import uuid4

import pytest
from fastapi import HTTPException

from backend.auth import CurrentUser
from backend.routers import table, table_data
from backend.services import desk_protocol, desk_workspace, prep_direct


def _make_db(tmp_path):
    db_path = tmp_path / "library.db"

    def connect():
        conn = sqlite3.connect(db_path)
        conn.execute(
            "CREATE TABLE IF NOT EXISTS library(owner TEXT, kind TEXT, id TEXT, body TEXT, PRIMARY KEY(owner,kind,id))"
        )
        conn.execute(
            "CREATE TABLE IF NOT EXISTS revisions(owner TEXT PRIMARY KEY, rev INTEGER NOT NULL)"
        )
        return conn

    return connect


def _seed_module(connect, owner: str, module: dict, rev: int = 1):
    with closing(connect()) as db, db:
        db.execute(
            "INSERT OR REPLACE INTO library(owner,kind,id,body) VALUES (?,?,?,?)",
            (owner, "modules", module["id"], json.dumps(module, ensure_ascii=False)),
        )
        db.execute("INSERT OR REPLACE INTO revisions(owner,rev) VALUES (?,?)", (owner, rev))


def _read_module(connect, owner: str, module_id: str) -> dict:
    with closing(connect()) as db:
        row = db.execute(
            "SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?",
            (owner, module_id),
        ).fetchone()
    return json.loads(row[0])


def _setup(monkeypatch, tmp_path):
    connect = _make_db(tmp_path)
    monkeypatch.setattr(table_data, "connect", connect)
    monkeypatch.setattr(table_data, "revision", lambda db, owner: db.execute("SELECT rev FROM revisions WHERE owner=?", (owner,)).fetchone()[0])
    user = CurrentUser("u1", "admin", "admin", session_id="s1")
    return connect, user


def test_rejects_existing_entries_module(monkeypatch, tmp_path):
    connect, user = _setup(monkeypatch, tmp_path)
    _seed_module(
        connect,
        user.id,
        {
            "id": "m1",
            "title": "旧模组",
            "system": "coc",
            "source": "【第1页】旧原文",
            "entries": [{"id": "e1", "kind": "人物", "name": "张三", "text": "已有条目"}],
        },
        rev=3,
    )
    for mode, confirm in (("app", True), ("mcp", False)):
        with pytest.raises(HTTPException) as exc:
            prep_direct.start(
                user,
                prep_direct.ParseStart(
                    request_id=uuid4(), module="m1", revision=3, mode=mode, confirm_model=confirm
                ),
                launch_worker=False,
            )
        assert exc.value.status_code == 409
        assert "禁止覆盖" in exc.value.detail


def test_app_mode_requires_confirm_model(monkeypatch, tmp_path):
    connect, user = _setup(monkeypatch, tmp_path)
    _seed_module(
        connect,
        user.id,
        {"id": "m2", "title": "新模组", "system": "coc", "source": "【第1页】雾港码头。", "entries": []},
        rev=1,
    )
    with pytest.raises(HTTPException) as exc:
        prep_direct.start(
            user,
            prep_direct.ParseStart(request_id=uuid4(), module="m2", revision=1, mode="app", confirm_model=False),
            launch_worker=False,
        )
    assert exc.value.status_code == 422
    assert "confirm_model" in exc.value.detail


def test_app_mode_runs_full_pipeline_and_saves_module(monkeypatch, tmp_path):
    connect, user = _setup(monkeypatch, tmp_path)
    _seed_module(
        connect,
        user.id,
        {
            "id": "m-app",
            "title": "雾港短篇",
            "system": "coc",
            "source": "【第1页】雾港码头站着守夜人林伯，他提着铜灯。",
            "entries": [],
        },
        rev=2,
    )
    monkeypatch.setattr(table, "read_model", lambda scope: {"model": "mock-model", "baseUrl": "http://127.0.0.1/v1"})
    monkeypatch.setattr(table, "resolve_model", lambda cfg: cfg)

    calls = []

    async def fake_ask(req, instructions, data, model_cls, approved_config=None):
        calls.append(model_cls.__name__)
        if model_cls is table.Entries:
            return table.Entries(
                entries=[
                    {
                        "id": "tmp",
                        "kind": "人物",
                        "name": "林伯",
                        "text": "守夜人林伯，提着铜灯。",
                        "identity": "守夜人",
                        "page": 1,
                        "quote": "守夜人林伯，他提着铜灯。",
                        "secret": True,
                    }
                ]
            )
        if model_cls is table.Proofread:
            return table.Proofread(exposures=[], additions=[], warnings=[])
        if model_cls is table.Review:
            return table.Review(changes=[], warnings=[])
        raise AssertionError(f"unexpected model: {model_cls}")

    monkeypatch.setattr(table, "ask", fake_ask)

    async def run():
        started = prep_direct.start(
            user,
            prep_direct.ParseStart(
                request_id=uuid4(), module="m-app", revision=2, mode="app", confirm_model=True
            ),
            launch_worker=False,
        )
        assert started["state"] == "active"
        await prep_direct._run_app_worker(user, started["task_id"])
        return prep_direct.status(user, prep_direct.ParseStatus(task_id=started["task_id"]))

    final = asyncio.run(run())
    assert final["state"] == "completed"
    assert final["entries_count"] == 1
    assert calls == ["Entries", "Proofread", "Review"]

    saved = _read_module(connect, user.id, "m-app")
    assert len(saved["entries"]) == 1
    assert saved["entries"][0]["name"] == "林伯"
    assert "prepReport" in saved
    assert "prepOriginal" in saved


def test_mcp_mode_step_by_step_never_calls_app_model(monkeypatch, tmp_path):
    connect, user = _setup(monkeypatch, tmp_path)
    _seed_module(
        connect,
        user.id,
        {
            "id": "m-mcp",
            "title": "钟楼短篇",
            "system": "coc",
            "source": "【第1页】钟楼入口锁着，守门人老陈站在门外。",
            "entries": [],
        },
        rev=5,
    )

    async def fail_if_called(*args, **kwargs):
        raise AssertionError("mode=mcp must never call table.ask")

    monkeypatch.setattr(table, "ask", fail_if_called)

    st = prep_direct.start(
        user,
        prep_direct.ParseStart(request_id=uuid4(), module="m-mcp", revision=5, mode="mcp"),
        launch_worker=False,
    )
    assert st["state"] == "active"
    assert st["next_step"]["stage"] == "extract"

    # Bad JSON rejected with 422, keeping the same request_id active
    with pytest.raises(HTTPException) as bad:
        prep_direct.submit(
            user,
            prep_direct.ParseSubmit(
                task_id=st["task_id"],
                request_id=st["next_step"]["request_id"],
                draft="{not valid json",
            ),
        )
    assert bad.value.status_code == 422

    # Unformatted NPC without template sections rejected in mode=mcp
    with pytest.raises(HTTPException) as unformatted:
        prep_direct.submit(
            user,
            prep_direct.ParseSubmit(
                task_id=st["task_id"],
                request_id=st["next_step"]["request_id"],
                draft=json.dumps(
                    {
                        "entries": [
                            {
                                "id": "t1",
                                "kind": "人物",
                                "name": "老陈",
                                "text": "守门人老陈站在门外。",
                                "page": 1,
                                "quote": "守门人老陈站在门外。",
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
            ),
        )
    assert unformatted.value.status_code == 422
    assert "模板分节" in unformatted.value.detail

    # Valid extract with template section
    st = prep_direct.submit(
        user,
        prep_direct.ParseSubmit(
            task_id=st["task_id"],
            request_id=st["next_step"]["request_id"],
            draft=json.dumps(
                {
                    "entries": [
                        {
                            "id": "t1",
                            "kind": "人物",
                            "name": "老陈",
                            "text": "【背景与性格】\n守门人老陈站在门外。",
                            "page": 1,
                            "quote": "守门人老陈站在门外。",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
        ),
    )
    assert st["next_step"]["stage"] == "proof"

    # Empty proof rejected when gated entry lacks disclosure
    with pytest.raises(HTTPException) as empty_proof:
        prep_direct.submit(
            user,
            prep_direct.ParseSubmit(
                task_id=st["task_id"],
                request_id=st["next_step"]["request_id"],
                draft=json.dumps({"exposures": [], "additions": [], "warnings": []}),
            ),
        )
    assert empty_proof.value.status_code == 422
    assert "披露条件" in empty_proof.value.detail

    # Valid proof with explicit explanation
    st = prep_direct.submit(
        user,
        prep_direct.ParseSubmit(
            task_id=st["task_id"],
            request_id=st["next_step"]["request_id"],
            draft=json.dumps({"exposures": [], "additions": [], "warnings": ["原文未给出检定披露条件"]}),
        ),
    )
    assert st["next_step"]["stage"] == "finalize"

    # Valid finalize -> saves directly (no 场景 so skeleton skipped)
    st = prep_direct.submit(
        user,
        prep_direct.ParseSubmit(
            task_id=st["task_id"],
            request_id=st["next_step"]["request_id"],
            draft=json.dumps({"changes": [], "warnings": []}),
        ),
    )
    assert st["state"] == "completed"
    assert st["entries_count"] == 1

    saved = _read_module(connect, user.id, "m-mcp")
    assert saved["entries"][0]["name"] == "老陈"


def test_desk_mcp_schema_exposes_direct_parse_actions():
    cmd = desk_protocol.Preparation(action="schema")
    user = CurrentUser("u1", "admin", "admin", session_id="s1")
    schemas = asyncio.run(desk_workspace.preparation(user, cmd))
    for action in ("parse", "parse_status", "parse_submit"):
        assert action in schemas
    assert "title" in schemas["import_book"]["properties"]
    assert "book_id" in schemas["import_source"]["properties"]
    assert "first" in schemas["import_source"]["properties"]
    assert "last" in schemas["import_source"]["properties"]


def test_import_source_with_book_links_documents_for_pdf_preview(monkeypatch, tmp_path):
    from backend.services import prep_workspace

    connect, user = _setup(monkeypatch, tmp_path)
    with closing(connect()) as db, db:
        db.execute("INSERT OR REPLACE INTO revisions(owner,rev) VALUES (?,?)", (user.id, 1))
    monkeypatch.setattr(table_data, "scope", lambda u: {"generation": "g1"})

    result = prep_workspace.dispatch(
        user,
        "import_source",
        prep_workspace.ImportSource(
            title="短篇一：黑门",
            system="coc",
            source="【第12页】黑门前有石碑。\n【第240页】附录怪物数据。",
            revision=1,
            book_id="book-300",
            pages=[12, 240],
        ),
    )
    saved = _read_module(connect, user.id, result["module"])
    assert saved["title"] == "短篇一：黑门"
    assert saved["bookId"] == "book-300"
    assert saved["documents"] == [
        {
            "id": "book-300",
            "bookId": "book-300",
            "title": "短篇一：黑门",
            "text": "【第12页】黑门前有石碑。\n【第240页】附录怪物数据。",
            "selectedPages": [12, 240],
        }
    ]
    assert "source" not in saved
    assert isinstance(result["app_model_configured"], bool)


def test_import_book_mixed_pdf_reports_all_empty_pages_and_supports_allow_empty(monkeypatch, tmp_path):
    from backend import config
    from backend.mcp_server.tools import library as mcp_library
    from backend.routers.books import pages as book_pages
    from backend.services import prep_workspace

    connect, user = _setup(monkeypatch, tmp_path)
    with closing(connect()) as db, db:
        db.execute("INSERT OR REPLACE INTO revisions(owner,rev) VALUES (?,?)", (user.id, 1))
    monkeypatch.setattr(table_data, "scope", lambda u: {"generation": "g1"})

    class DummySession:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def query(self, *args):
            return self

        def join(self, *args):
            return self

        def filter(self, *args):
            return []

    monkeypatch.setattr(config, "SessionLocal", lambda: DummySession())
    monkeypatch.setattr(mcp_library, "load_book", lambda ctx, bid: {"title": "大故事集", "page_count": 300})
    fake_pages = {12: "黑门前有石碑。", 13: "   ", 240: ""}
    monkeypatch.setattr(
        book_pages,
        "get_page_text",
        lambda book_id, page_num, current_user, db: {"text": fake_pages.get(page_num, "")},
    )

    with pytest.raises(HTTPException) as exc:
        prep_workspace.dispatch(
            user,
            "import_book",
            prep_workspace.ImportBook(
                book_id="anthology-1",
                title="短篇一",
                system="coc",
                revision=1,
                pages=[12, 13, 240],
            ),
        )
    assert exc.value.status_code == 409
    assert "13" in exc.value.detail and "240" in exc.value.detail

    result = prep_workspace.dispatch(
        user,
        "import_book",
        prep_workspace.ImportBook(
            book_id="anthology-1",
            title="短篇一",
            system="coc",
            revision=1,
            pages=[12, 13, 240],
            allow_empty=True,
        ),
    )
    saved = _read_module(connect, user.id, result["module"])
    assert saved["documents"][0]["selectedPages"] == [12, 13, 240]
    assert saved["documents"][0]["text"] == "【第12页】\n黑门前有石碑。"
