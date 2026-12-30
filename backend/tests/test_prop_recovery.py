"""Real paired database backups and optional isolated Codex roleplay smoke test."""

from contextlib import closing
import json
import os
import sqlite3
from uuid import uuid4

import pytest

from backend.services import pairing, prop_art
from backend.tests.test_paired_backup import profile as profile
from backend.tests.test_prop_interaction import state
from backend.tests.test_table_host import client as client, game as game, save
from desktop import paired_backup as backup


def test_prop_restore(profile, tmp_path):
    root, file = profile
    owner = str(uuid4())
    with closing(sqlite3.connect(file)) as main, main:
        main.execute(
            "insert into users(id,username,role,hashed_password,is_guest) values (?,'test','admin','before',0)",
            (owner,),
        )
    current = state(50)
    current["props"][35]["owner"] = "b"
    current["propViews"] = {'["a","p0","received"]': dict(back=True)}
    with closing(pairing.open_library(file, True)) as db, db:
        prop_art.setup(db)
        db.execute("insert into revisions values(?,1)", (owner,))
        db.execute(
            "insert into library values(?,?,?,?)", (owner, "modules", "m", json.dumps(dict(id="m")))
        )
        db.execute(
            "insert into library values(?,?,?,?)",
            (owner, "sessions", "s", json.dumps(dict(id="s", moduleId="m", state=current))),
        )
    earlier, newer, target = [tmp_path / name for name in ("earlier", "newer", "restored")]
    pin = backup.pack(root, earlier, stopped=True, table="present")
    authority = backup.pack(root, newer, stopped=True, table="present")
    backup.restore(earlier, pin, target, authority=newer, authority_pin=authority, approved=[owner])
    with closing(pairing.open_library(target / "data" / file.name, False)) as db:
        saved = db.execute(
            "SELECT body FROM library WHERE owner=? AND kind='sessions'", (owner,)
        ).fetchone()
        assert json.loads(saved[0])["state"] == current


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="isolated real host")
def test_watch_host(game):
    client, post, event, data = game
    module = dict(
        title="失踪钟表匠",
        system="coc",
        entries=[
            dict(
                id="scene",
                kind="场景",
                name="钟楼",
                text="柜台有短链和长链银质怀表。拾取时分别发放需持续追踪的独立道具。"
                "短链款内部刻字需要普通聆听成功辨别机芯开关才能看到。成功后把北塔刻字记为线索，并更新短链款的公开道具面板。",
            )
        ],
    )
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3
    assert post("start").is_success
    event("拿起柜台上两枚银质怀表，各自收入我的背包，先不检查。")
    response = post("turn")
    assert response.is_success, response.text
    answer = response.json()
    grants = [c["grant"] for c in answer.get("propChanges", []) if "grant" in c]
    assert len(grants) == 2 and grants[0]["id"] != grants[1]["id"], answer
    assert "北塔" not in json.dumps(answer, ensure_ascii=False)
    assert post("replay").json() == answer
    session = client.get("/table/library").json()["sessions"][0]
    session["state"]["props"] = grants
    session.pop("hostPending")
    session["turns"].append(
        dict(role="assistant", text=answer["text"], propIds=[p["id"] for p in grants])
    )

    def commit():
        assert save(client, data["revision"], "sessions", "s", session).is_success
        data["revision"] += 1

    commit()
    short = next(p for p in grants if "短" in p["description"] or "短" in p["name"])
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(
        dict(
            role="user",
            text="仔细听短链怀表的声音，进行普通聆听检定。",
            hostKind="action",
            hostEvent=data["event"],
            propAction=dict(
                id=short["id"],
                version=short["origin"],
                branch="s",
                owner="pc",
                kind="inspect",
                value="仔细听短链怀表的声音",
            ),
        )
    )
    commit()
    first = post("turn").json()
    assert first["check"]["skill"] == "聆听" and first["check"]["difficulty"] == 1
    assert not first.get("clues") and "北塔" not in json.dumps(first, ensure_ascii=False)
    session.pop("hostPending")
    session["turns"].append(dict(role="assistant", text=first["text"]))
    session["hostCheck"] = first["check"]
    commit()
    data["event"] = session["hostPending"] = str(uuid4())
    session["turns"].append(
        dict(
            role="system",
            text="聆听 · 普通检定（技能 50） · D100 23 / 目标 50 · 困难成功",
            hostKind="roll",
            speaker="掷骰",
            hostEvent=data["event"],
            hostCheck=session.pop("hostCheck"),
            hostDice=[20, 3],
        )
    )
    commit()
    settled = post("turn").json()
    assert post("replay").json() == settled
    assert settled["propId"] == short["id"] and len(settled["clues"]) == 1, settled
    assert any(
        c.get("id") == short["id"] and "北塔" in c["panel"]["text"]
        for c in settled.get("propChanges", [])
    ), settled
