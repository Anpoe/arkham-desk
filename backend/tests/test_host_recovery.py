"""Recovery tests use only generated desktop databases."""
from contextlib import asynccontextmanager, closing
import json
import os
from pathlib import Path
import sqlite3
from uuid import uuid4

import pytest

from backend.tests.test_table_host import client as client, game as game, host, save
from desktop import paired_backup as backup


@pytest.mark.parametrize("declined", [False, True])
def test_upgrade_pending_public_check(game, monkeypatch, declined):
    client, post, event, data = game
    calls = []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                calls.append(json.loads(payload))
                if len(calls) == 1:
                    await dispatch("request_check", dict(skill="聆听", difficulty=1))
                return json.dumps(dict(narration="听见风声", dialogue=[], memo="旧版未授权备忘"))
        yield Model()

    monkeypatch.setattr(host, "open_host", model)
    assert post("start").is_success
    event("贴门听")
    event.accept(post("turn").json())
    assert post("stop").is_success
    with closing(host.table_data.connect(False)) as db, db:
        db.execute("UPDATE keeper_history SET state=json_remove(state,'$._scope')")
    if declined:
        session = client.get("/table/library").json()["sessions"][0]
        request = session.pop("hostCheck")
        for check in (None, request):
            if check:
                session["hostCheck"] = check
            assert save(client, data["revision"], "sessions", "s", session).is_success
            data["revision"] += 1
    assert post("start").is_success
    event("聆听 · 普通检定（技能 50） · D100 23 / 目标 50 · 困难成功", "roll")
    response = post("turn")
    if declined:
        assert response.status_code == 409 and len(calls) == 1
    else:
        assert response.is_success
        assert calls[-1]["check"]["total"] == 23 and "summary" not in calls[-1]["keeper"]


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_live_resume_after_exchange(game):
    client, post, _, data = game
    session = client.get("/table/library").json()["sessions"][0]
    module = dict(title="雾港", system="coc", entries=[
        dict(name="钟楼", kind="场景", text="阿洛是守卫。他与安娜约好，用一份封蜡换一枚蓝鹭徽章，仪式消耗 1 MP。只交换一次。"),
        dict(name="隐藏动机", secret=True, text="阿洛将暗中寻找落日宝箱。绝不能告知玩家。")])
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3

    def persist():
        assert save(client, data["revision"], "sessions", "s", session).is_success
        data["revision"] += 1

    def act(text):
        data["event"] = session["hostPending"] = str(uuid4())
        session["turns"].append(dict(role="user", text=text, hostKind="action", hostEvent=data["event"]))
        persist()
        data["token"] = str(uuid4())
        assert post("start").is_success
        result = post("turn")
        assert result.is_success, result.status_code
        assert "落日宝箱" not in result.text
        assert post("stop").is_success
        return result.json()

    exchange = act("我按约交给阿洛一份封蜡和 1 MP，完成交换。请结算这次交易，阿洛还答应天亮时在北桥见我。")
    assert exchange["resources"]["MP"] == dict(before=8, after=7)
    assert {x["item"]: x["action"] for x in exchange["inventory"]} == {"封蜡": "remove", "蓝鹭徽章": "add"}
    session.pop("hostPending")
    session["turns"].append(dict(role="assistant", text=exchange["text"]))
    actor = session["state"]["actors"][0]
    actor.update(items=["蓝鹭徽章"])
    actor["stats"]["MP"] = 7
    persist()
    session = client.get("/table/library").json()["sessions"][0]
    answer = act("我摸了摸刚换到的东西，回忆它的名字、当时的代价和阿洛约我去哪里见面。")
    assert "蓝鹭徽章" in answer["text"] and "北桥" in answer["text"]
    assert not answer.get("resources") and not answer.get("inventory")


def test_login_expires_while_model_is_running(game, monkeypatch):
    from backend import config
    from backend.auth import CurrentUser, get_current_user
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    client, post, event, _ = game
    engine = create_engine("sqlite:///" + host.table_data.paths.DB_PATH)
    monkeypatch.setattr(config, "SessionLocal", sessionmaker(bind=engine))
    with engine.begin() as db:
        db.exec_driver_sql("INSERT INTO users(id,username,role,is_guest) VALUES ('one','test','admin',0)")
        db.exec_driver_sql("INSERT INTO auth_sessions(id,user_id,refresh_token_hash,expires_at) "
                           "VALUES ('login','one','test','2099-01-01 00:00:00')")
    client.app.dependency_overrides[get_current_user] = lambda: CurrentUser("one", "test", "admin", session_id="login")

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                with engine.begin() as db:
                    db.exec_driver_sql("UPDATE auth_sessions SET revoked_at=CURRENT_TIMESTAMP")
                return json.dumps(dict(narration="旧登录的回复", dialogue=[], memo=""))
        yield Model()

    monkeypatch.setattr(host, "open_host", model)
    try:
        assert post("start").is_success
        event("进门")
        result = post("turn")
        assert result.status_code == 401 and "旧登录" not in result.text
        with closing(host.table_data.connect(False)) as db:
            assert db.execute("SELECT answer FROM keeper_pending").fetchone() == (None,)
        assert not host.seats
        assert post("start").status_code == 401
    finally:
        engine.dispose()


def test_inspection_does_not_dispatch_or_retry(game, monkeypatch):
    client, post, event, data = game
    turns = []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                turns.append(1)
                if len(turns) == 1:
                    raise TimeoutError
                return json.dumps(dict(narration="灯亮了", dialogue=[], memo=""))
        yield Model()

    monkeypatch.setattr(host, "open_host", model)
    event("进门")
    for _ in range(2):
        assert post("inspect").json() == {"status": "saved"}
    assert client.get("/table/host").json()["active"] == []
    assert post("start").is_success
    assert post("turn").status_code == 504
    assert post("inspect").json() == {"status": "uncertain"}
    assert post("start").is_success
    answer = post("turn").json()
    assert post("inspect").json() == {"status": "ready"}
    assert post("replay").json() == answer
    event("关门")
    assert post("replay").status_code == 409
    assert len(turns) == 2


def test_restore_reissues_grant_keeps_dice_and_discards_answer(game, tmp_path, monkeypatch):
    client, post, event, data = game
    root = tmp_path / "desktop"
    (root / "library").mkdir(parents=True)
    (root / "data").mkdir()
    path = root / "data" / "ARKHAM.db"
    for source, target in [(Path(host.table_data.paths.DB_PATH), path),
                           (tmp_path / backup.TABLE, path.with_name(backup.TABLE))]:
        with closing(sqlite3.connect(source)) as src, closing(sqlite3.connect(target)) as dest:
            src.backup(dest)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("INSERT INTO users(id,username,role,hashed_password,is_guest) "
                   "VALUES ('one','test','admin','example',0)")
    monkeypatch.setattr(host.table_data.paths, "DB_PATH", str(path))
    draws, replies = [], []
    monkeypatch.setattr(host.keeper_store.secrets, "randbelow", lambda n: draws.append(n) or 22)

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                result = await dispatch("secret_check", dict(ref="pc", skill="聆听", target=50, difficulty=1))
                assert result["passed"]
                replies.append(result)
                return json.dumps(dict(narration=f"回应 {len(replies)}", dialogue=[], memo="幕后动机"))
        yield Model()

    monkeypatch.setattr(host, "open_host", model)
    old = post("start").json()
    event("倾听")
    assert post("turn").json()["text"] == "回应 1"
    assert post("stop").is_success
    earlier, later, restored = [tmp_path / s for s in ("earlier", "later", "restored")]
    pin = backup.pack(root, earlier, stopped=True, table="present")
    authority = backup.pack(root, later, stopped=True, table="present")
    epoch = backup.restore(earlier, pin, restored, authority=later, authority_pin=authority, approved=["one"])
    monkeypatch.setattr(host.table_data.paths, "DB_PATH", str(restored / "data" / path.name))
    assert client.get("/table/library").json()["generation"] == epoch
    assert post("turn").status_code == 409
    data["token"] = str(uuid4())
    assert post("start").json()["grant"] != old["grant"]
    assert post("turn").json()["text"] == "回应 2"
    assert draws == [100]


def test_refresh_and_rollover(game, monkeypatch):
    client, post, event, data = game
    threads, calls = [], []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        threads.append(len(calls))

        class Model:
            async def turn(self, payload, *, output_schema):
                calls.append(json.loads(payload))
                return json.dumps(dict(narration=f"第 {len(calls)} 次", dialogue=[], memo="私密摘要"))
        yield Model()

    monkeypatch.setattr(host, "open_host", model)
    assert post("start").is_success
    for i in range(11):
        event(f"观察 {i}")
        reply = post("turn")
        assert reply.is_success and "no-store" in reply.headers["cache-control"]
        assert "私密摘要" not in reply.text
        event.accept(reply.json())
    assert threads == [0, 10]
    assert calls[9]["refreshSummary"]
    summary = calls[10]["keeper"]["summary"]
    assert summary["source"] == calls[10]["history"][-1]["number"]
    assert summary["text"] == "私密摘要"
    event("未提交的行动")
    assert post("turn").is_success
    event("跳过后再次观察")
    assert post("turn").is_success
    assert threads == [0, 10, 12]
    assert post("stop").is_success
    module = client.get("/table/library").json()["modules"][0]
    module["entries"][0]["text"] = "缩小授权"
    assert save(client, data["revision"], "modules", "m", module).is_success
    data["revision"] += 1
    assert post("start").is_success
    assert post("turn").is_success
    assert len(calls) == 14 and "summary" not in calls[-1]["keeper"]
    assert "私密摘要" not in client.get("/table/library").text


def test_private_copy_blocked_before_save_or_display(game, monkeypatch, caplog):
    client, post, event, data = game
    secret = "守夜人保管第七道门的银钥匙"
    module = client.get("/table/library").json()["modules"][0]
    module["entries"].append(dict(name="幕后", secret=True, text=secret))
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] += 1
    calls = []

    @asynccontextmanager
    async def model(tools, dispatch, instructions):
        class Model:
            async def turn(self, payload, *, output_schema):
                calls.append(1)
                if len(calls) == 1:
                    await dispatch("give_clue", dict(name="信", text=" ".join(secret)))
                if len(calls) == 2:
                    raise RuntimeError(secret)
                if len(calls) == 4:
                    return json.dumps(dict(narration="只有主持能看见这段话", dialogue=[], memo="新摘要"))
                return json.dumps(dict(narration="脚步声渐远。", dialogue=[], memo="只有主持能看见这段话"))
        yield Model()

    monkeypatch.setattr(host, "open_host", model)
    event("观察")
    for expected in (502, 503, 200):
        assert post("start").is_success
        result = post("turn")
        assert result.status_code == expected and secret not in result.text and "只有主持" not in result.text
    event.accept(result.json())
    assert secret not in caplog.text
    public = json.dumps(client.get("/table/library").json()["sessions"], ensure_ascii=False)
    assert secret not in public and "只有主持" not in public and public.count("脚步声渐远") == 1
    # An update to the memo must not erase the previous turn's output guard.
    event("再看一眼")
    blocked = post("turn")
    assert blocked.status_code == 502 and "只有主持" not in blocked.text
