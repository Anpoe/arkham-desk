"""Isolated lifecycle integration check for a prepared source checkout."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import secrets
import urllib.request

HERE = Path(__file__).resolve().parent
root = HERE / "stage/service"
python = root / ("python/pythonw.exe" if os.name == "nt" else "python/bin/python3.12")
with tempfile.TemporaryDirectory() as folder:
    config = Path(folder) / "panel.json"
    config.write_text('{"mode":"dev","browser":true,"tray":false}', encoding="utf8")
    def launch():
        return subprocess.Popen(
            [
                python,
                "-I",
                "-B",
                "-X",
                "utf8",
                HERE / "manager.py",
                folder,
                sys.executable,
                "--workspace",
                "--smoke",
            ],
            cwd=root,
            stdin=-1,
            stdout=-1,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

    p = launch()

    def wait(phase, cmd="", check=lambda s: True, expected_error=""):
        if cmd:
            p.stdin.write((cmd + "\n").encode())
            p.stdin.flush()
        start = time.monotonic()
        while time.monotonic() - start < 125:
            data = json.loads(p.stdout.readline())
            if data["error"] and data["error"] != expected_error:
                print((Path(folder) / "service.log").read_text("utf8", errors="replace")[-1000:])
                raise RuntimeError(data)
            if data["phase"] == phase and check(data) and data["error"] == expected_error:
                assert "mode" not in data and "live" not in data
                print(phase, data["notice"], flush=True)
                return data
        raise TimeoutError(phase)

    try:
        wait("running")
        # The smoke manager suppresses actual browser windows, including after a cold start.
        wait("running", "play:resume:e99bbee6b8af")
        wait("stopped", "stop")
        wait("running", "play:new:e99bbee6b8af")
        for action in ("lan", "cloud"):
            state = wait("running", action, expected_error="请先在本机打开 ARKHAM 并创建管理员账号。")
            assert state[action]["phase"] == "off"
        wait("running", "folder")
        assert json.loads(config.read_text("utf8")) == {
            "browser": True, "tray": False, "lanEnabled": False, "auto": False
        }
        for enabled in (True, False):
            expected = dict(auto=enabled, browser=not enabled, tray=enabled)
            for key, value in expected.items():
                wait("running", key, lambda s: s[key] is value)
            assert json.loads(config.read_text("utf8")) == dict(expected, lanEnabled=False)
            p.stdin.close()
            assert p.wait(40) == 0
            p = launch()
            state = wait("running")
            assert all(state[k] is v for k, v in expected.items())
            assert state["cloud"]["phase"] == "off"
        import psutil

        owned = psutil.Process(p.pid).children()
        assert len(owned) == 1 and str(root / "serve.py") in owned[0].cmdline()
        owned[0].terminate()
        wait("starting")
        wait("running")
        wait("running", "backup", lambda s: "已备份" in s["notice"])
        assert list(Path(folder).glob("backups/*/ARKHAM.db"))
        # Opt in to binding the actual LAN interface on the test port.
        test_lan = "--test-lan" in sys.argv
        if test_lan:
            local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            setup = urllib.request.Request(
                "http://127.0.0.1:19489/api/auth/setup",
                data=json.dumps(dict(username="Tester", password=secrets.token_urlsafe(30))).encode(),
                headers={"Content-Type": "application/json"},
            )
            with local.open(setup, timeout=10) as response:
                assert response.status == 200

            def active(s):
                return s["lan"]["phase"] == "active"

            state = wait("running", "lan", active)
            assert state["lanEnabled"] and not state["lan"]["restored"]
            assert json.loads(config.read_text("utf8"))["lanEnabled"] is True
        wait("stopping", "restart")
        if test_lan:
            for attempt in range(2):
                if attempt:
                    p.stdin.close()
                    assert p.wait(40) == 0
                    p = launch()
                state = wait("running", check=active)
                assert state["lan"]["restored"] and state["cloud"]["phase"] == "off"
                with local.open(state["lan"]["url"], timeout=5) as response:
                    assert response.status == 200
            wait("running", "stop-lan", lambda s: s["lan"]["phase"] == "off")
            assert json.loads(config.read_text("utf8"))["lanEnabled"] is False
            p.stdin.close()
            assert p.wait(40) == 0
            p = launch()
        state = wait("running")
        assert not state["lanEnabled"] and state["lan"]["phase"] == "off"
        wait("stopped", "stop")
        wait("running", "start")
        wait("stopped", "stop")
    finally:
        p.stdin.close()
        assert p.wait(40) == 0
