"""Opt-in wall-clock trial. Uses the local Codex account and disposable game only."""
import os
import time
from uuid import uuid4

import pytest

from backend.services.host_runtime import Host
from backend.tests.test_table_host import client as client, game as game, host


@pytest.mark.skipif(not os.getenv("ARKHAM_SOAK_SECONDS"), reason="live endurance run")
def test_endurance(game, monkeypatch):
    client, post, event, data = game
    start = time.monotonic()
    duration = int(os.environ["ARKHAM_SOAK_SECONDS"])
    calls = []
    original = Host.turn

    async def counted(self, *args, **kwargs):
        calls.append(time.monotonic())
        return await original(self, *args, **kwargs)

    def wait_until(fraction, label):
        print(round(time.monotonic() - start, 2), label, len(calls), flush=True)
        n = len(calls)
        time.sleep(max(0, start + duration * fraction - time.monotonic()))
        assert n == len(calls)

    def reconnect():
        data["token"] = str(uuid4())
        assert post("start").is_success

    monkeypatch.setattr(Host, "turn", counted)
    reconnect()
    event("我贴着门听，请进行普通聆听检定。")
    wait_until(.002, "saved")
    first = post("turn")
    assert first.is_success, first.status_code
    assert first.json()["check"]["difficulty"] == 1
    event.accept(first.json())
    wait_until(.65, "check")

    async def restart():
        seat, = host.seats.values()
        proc = seat.host.proc
        if proc.returncode is None:
            proc.kill()
        await proc.wait()
        await host.close_all()

    client.portal.call(restart)
    reconnect()
    event("聆听 · 普通检定（技能 50） · D100 23 / 目标 50 · 困难成功", "roll")
    wait_until(.75, "rolled")
    seat, = host.seats.values()
    seat.deadline = time.monotonic() - 1
    assert post("turn").status_code == 409
    reconnect()
    # Break only the test model transport, never the machine's network.
    async def offline(self, *args, **kwargs):
        raise ConnectionResetError()

    with monkeypatch.context() as patch:
        patch.setattr(Host, "turn", offline)
        assert post("turn").status_code == 503
    reconnect()
    answer = post("turn")
    assert answer.is_success, answer.status_code
    assert answer.json()["clues"]
    assert post("stop").is_success
    wait_until(1, "staged")
    reconnect()
    assert post("inspect").json() == {"status": "ready"}
    replay = post("replay").json()
    assert replay == answer.json() and len(calls) == 2
    event.accept(replay)
    assert post("turn").status_code == 409
    saved = client.get("/table/library").json()["sessions"][0]
    assert not saved.get("hostPending")
    assert [turn["hostDice"] for turn in saved["turns"] if turn.get("hostDice")] == [[20, 3]]
    assert [turn["text"] for turn in saved["turns"] if turn["role"] == "assistant"] == [
        first.json()["text"], replay["text"]]
    print(round(time.monotonic() - start, 2), "confirmed", len(calls), flush=True)
