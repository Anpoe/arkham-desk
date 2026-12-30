"""Transport-level hand-off without a paid provider or a live login."""

from concurrent.futures import ThreadPoolExecutor
import json
from uuid import uuid4
from backend.tests.test_prep_pipeline import (
    ACTOR,
    pipeline as pipeline,
    game as game,
    client as client,
)
from backend.tests.test_table_data import save


def test_new_client_check_save(pipeline):
    c, _, create = pipeline
    url, task = create()
    team = dict(version=task["version"], members=[dict(actor=ACTOR, updated=None)])
    team["confirmation"] = c.post(url + "/launch", json=team).json()["confirmation"]
    branch = c.post(url + "/launch", json=team).json()["branch"]
    data = c.get("/table/library").json()
    session = next(s for s in data["sessions"] if s["id"] == branch)
    version = data["revision"]

    def persist():
        nonlocal version
        assert save(c, version, "sessions", branch, session).is_success
        version += 1

    def connect():
        pair = c.post("/table/host/pair", json=dict(branch=branch)).json()
        token = str(uuid4())

        def cmd(action):
            return c.post(
                "/table/host",
                json=dict(
                    action=action,
                    branch=branch,
                    token=token,
                    revision=version,
                    mcp_pair=pair["id"],
                    event=session.get("hostPending"),
                ),
            )

        def rpc(tool, **args):
            result = c.post(
                "/api/table/host/mcp",
                headers={
                    "Authorization": "Bearer " + pair["token"],
                    "Accept": "application/json, text/event-stream",
                },
                json=dict(
                    jsonrpc="2.0",
                    id=1,
                    method="tools/call",
                    params=dict(name="arkham_" + tool, arguments=args),
                ),
            ).json()["result"]
            return json.loads(result["content"][0]["text"])

        started = cmd("start")
        assert started.is_success, started.text
        return cmd, rpc

    for rolling in (False, True):
        cmd, rpc = connect()
        try:
            event = str(uuid4())
            session["hostPending"] = event
            turn = dict(role="user", text="我在钟楼听动静", hostKind="action", hostEvent=event)
            if rolling:
                turn.update(
                    role="system",
                    speaker="掷骰",
                    hostKind="roll",
                    hostDice=[20, 3],
                    text="聆听 · 困难检定（技能 50） · D100 23 / 目标 25 · 困难成功",
                    hostCheck=session.pop("hostCheck"),
                )
            session["turns"].append(turn)
            persist()
            with ThreadPoolExecutor(1) as pool:
                pending = pool.submit(cmd, "turn")
                job = rpc("wait", seconds=3)
                if "context" not in job:
                    cmd("stop")
                    raise AssertionError((job, pending.result(4).text))
                key = job["turn"]
                if not rolling:
                    assert "幕后秘密" in str(job["context"])
                    assert "error" not in rpc(
                        "action",
                        turn=key,
                        request="1",
                        name="request_check",
                        arguments=dict(skill="聆听", difficulty=2),
                    )
                else:
                    assert job["context"]["check"]["passed"]
                rpc(
                    "finish",
                    turn=key,
                    narration="听见门外的脚步。" if rolling else "请做聆听检定。",
                    dialogue=[],
                    memo="",
                )
                reply = pending.result(5)
                assert reply.is_success, reply.text
                answer = reply.json()
            session.pop("hostPending")
            if not rolling:
                session["hostCheck"] = answer["check"]
            session["turns"].append(dict(role="assistant", text=answer["text"]))
            persist()
        finally:
            cmd("stop")
    data = c.get("/table/library").json()
    assert "幕后秘密" not in str(data)
    assert (
        next(s for s in data["sessions"] if s["id"] == branch)["turns"][-1]["text"]
        == "听见门外的脚步。"
    )

    from backend.tests.test_prep_pipeline import TEXT

    new_url, new_task = create(TEXT.replace("离开。", "离开！"), revision=version)
    assert new_task["reused"] == 1
    plan = c.post(new_url + "/update", json=dict(branch=branch))
    assert plan.is_success, plan.text
    proof = dict(branch=branch, confirmation=plan.json()["confirmation"])
    assert c.post(new_url + "/update", json=proof).json() == dict(branch=branch)
    assert c.post(new_url + "/update", json=proof).status_code == 409
    from backend.routers import table_data
    from backend.services import prep_progress
    from contextlib import closing

    earlier = dict(session, id="earlier", parentId=branch, turns=session["turns"][:2], branchAt=3)
    assert save(c, version + 1, "sessions", "earlier", earlier).is_success
    with closing(table_data.connect()) as db:
        current = prep_progress.checkpoint(db, "one", branch, session["moduleId"])
        assert "prepEdition" in json.loads(current[2])
        past = prep_progress.checkpoint(db, "one", "earlier", session["moduleId"])
        assert not past or "prepEdition" not in json.loads(past[2])

    restore = dict(branch=branch, restore=True)
    preview = c.post(new_url + "/update", json=restore)
    assert preview.is_success, preview.text
    restore["confirmation"] = preview.json()["confirmation"]
    assert c.post(new_url + "/update", json=restore).is_success
    with closing(table_data.connect()) as db:
        current = prep_progress.checkpoint(db, "one", branch, session["moduleId"])
        assert "prepEdition" not in json.loads(current[2])
