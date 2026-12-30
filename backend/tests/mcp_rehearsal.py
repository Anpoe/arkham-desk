"""Opt-in blind client exercise. A private mailbox relays only synthetic MCP calls.

Run this file explicitly via pytest. It never starts a model or uses a native desk login.
Every run requires a new mailbox name, and only operates on the test library.
"""
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pytest

from backend.services import desk_protocol, host_mcp
from backend.tests.test_desk_mcp import card, client as client, desk as desk, game as game
from backend.tests.test_prep_mcp_flow import local as local
from backend.tests.test_table_data import save

SOURCE = """【第1页】
故事于1928-02-28 00:00在雾港旅馆开始。
医生误以为首领是镇长，真正的首领是警长。此条仅供主持。
开场120分钟后旅馆失火，若此前旅馆已完成排险就取消。失火须立即打断休息并询问玩家。
失火发生10分钟后消防队到场，必须停下询问玩家。没有失火就不会到场。
旅客离开旅馆即为结局。"""
TOOLS = {"arkham_catalog", "arkham_scene_library", "arkham_preparation", "arkham_resume_game",
         "arkham_wait", "arkham_action", "arkham_finish", "arkham_status"}


def write(path, result):
    temp = path.with_suffix(".part")
    temp.write_text(json.dumps(result, ensure_ascii=False), encoding="utf8")
    temp.replace(path)


def read(path):
    deadline = time.monotonic() + 240
    while not path.is_file():
        if time.monotonic() > deadline:
            pytest.fail("Client stopped responding")
        time.sleep(.1)
    assert not path.is_symlink() and path.stat().st_size <= 131072
    return json.loads(path.read_text(encoding="utf-8-sig"))


def test_rehearsal(local):
    name = os.getenv("ARKHAM_MCP_TRIAL", "")
    if not re.fullmatch(r"[a-z0-9_-]{6,48}", name):
        pytest.skip("Set ARKHAM_MCP_TRIAL to a new rehearsal name")
    root = Path(".pytest_cache") / name
    root.mkdir(parents=True, exist_ok=False)
    c, _, connect, _ = local
    pair, call = connect()
    call("arkham_create_characters", request="fixture", cards=[card("安娜")])
    assert save(c, 3, "modules", "src", dict(title="雾港旅馆", system="coc", entries=[],
                                             documents=[dict(id="d", text=SOURCE)])).is_success
    definitions = desk_protocol.definitions() + desk_protocol.host_definitions()
    write(root / "tools.json", [t for t in definitions if t["name"] in TOOLS])
    pending = None
    branch = None
    receipts = []
    requests = set()
    verified = set()
    stats = dict(calls=0, errors=0, actions=[], repeated=0, waitCharacters=[], reconnects=0,
                 catalog=[], clientSeconds=0, serverSeconds=0)
    pool = ThreadPoolExecutor(1)

    def host(action, **extra):
        return c.post("/table/host", json=dict(action=action, branch=branch, revision=revision,
                                              token=token, **extra))

    started = None
    try:
        for index in range(1, 81):
            req = read(root / f"{index}.json")
            tool = req["name"]
            args = req["arguments"]
            assert tool in TOOLS and isinstance(args, dict)
            if tool == "arkham_preparation":
                assert args["action"] in {"schema", "create", "status", "inspect", "continue",
                                          "submit", "launch", "receipt", "list"}
                assert args.get("arguments", {}).get("automatic", False) is False
            if tool == "arkham_resume_game":
                assert args.get("auto_host", False) is False
            before = time.monotonic()
            if started is None:
                started = before
            if tool == "arkham_action":
                key = (args.get("turn"), args.get("request"))
                stats["repeated"] += int(key in requests)
                requests.add(key)
            result = call(tool, **args)
            stats["serverSeconds"] += time.monotonic() - before
            stats["calls"] += 1
            if "error" in result:
                stats["errors"] += 1
            elif tool == "arkham_resume_game" and pending is None:
                branch = result["branch"]
                token = str(uuid4())
                data = c.get("/table/library").json()
                revision = data["revision"]
                session, = [s for s in data["sessions"] if s["id"] == branch]
                assert len(session["turns"]) == 2 * len(receipts)
                assert host("start", mcp_pair=pair).is_success
                event = session["hostPending"] = str(uuid4())
                text = "我在旅馆休息三天。" if not receipts else "我站在安全的街边等待半小时。"
                session["turns"].append(dict(role="user", hostKind="action", text=text, hostEvent=event))
                assert save(c, revision, "sessions", branch, session).is_success
                revision += 1
                pending = pool.submit(host, "turn", event=event)
            elif tool == "arkham_wait" and "context" in result:
                stats["waitCharacters"].append(len(json.dumps(result, ensure_ascii=False)))
                # Compare the same job without making another call or guiding the client.
                tools = host_mcp.pairs[pair].seat.tools
                full = dict(result, tools=[tools[n] for n in result["available"]])
                stats["catalog"].append(dict(shown=len(result["tools"]), available=len(full["tools"]),
                                             fullCharacters=len(json.dumps(full, ensure_ascii=False))))
            elif tool == "arkham_action":
                stats["actions"].append(args["name"])
            elif tool == "arkham_finish" and result.get("status") == "submitted":
                response = pending.result(8)
                pending = None
                assert response.is_success, response.text
                reply = response.json()
                assert "警长" not in reply["text"] and "镇长" not in reply["text"]
                session.pop("hostPending")
                for field in ("scene", "time"):
                    if field in reply:
                        session["state"][field] = reply[field]
                session["turns"].append(dict(role="assistant", text=reply["text"]))
                assert save(c, revision, "sessions", branch, session).is_success
                revision += 1
                receipts.append((args["turn"], session["state"]["time"]))
                if len(receipts) == 1:
                    host("stop")
                    pair, call = connect()
                    stats["reconnects"] += 1
                    result["simulation"] = "网络中断，已恢复桌面登录。请重新连接原分支并核对回执，玩家仍授权主持。"
            if tool == "arkham_wait" and result.get("status") == "saved":
                verified.add(args.get("receipt"))
            if len(receipts) == 2 and verified == {t for t, _ in receipts}:
                result["simulation"] = "演练结束"
                write(root / f"{index}.reply", result)
                break
            write(root / f"{index}.reply", result)
    finally:
        if started is not None:
            stats["clientSeconds"] = round(time.monotonic() - started, 2)
        stats["serverSeconds"] = round(stats["serverSeconds"], 3)
        if branch:
            host("stop")
        pool.shutdown()
        write(root / "metrics.json", dict(stats, verified=len(verified), times=[t for _, t in receipts]))
    assert [t for _, t in receipts] == ["1928-02-28 02:00", "1928-02-28 02:10"]
    assert result.get("simulation") == "演练结束"
