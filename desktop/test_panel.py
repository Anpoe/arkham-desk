"""Isolated lifecycle integration check for a prepared source checkout."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
root = HERE / "stage/service"
python = root / ("python/pythonw.exe" if os.name == "nt" else "python/bin/python3.12")
with tempfile.TemporaryDirectory() as folder:
    config = Path(folder) / "panel.json"
    config.write_text('{"mode":"dev","browser":true,"tray":false}', encoding="utf8")
    p = subprocess.Popen(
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

    def wait(phase, cmd="", check=lambda s: True):
        if cmd:
            p.stdin.write((cmd + "\n").encode())
            p.stdin.flush()
        start = time.monotonic()
        while time.monotonic() - start < 125:
            data = json.loads(p.stdout.readline())
            if data["error"]:
                print((Path(folder) / "service.log").read_text("utf8", errors="replace")[-1000:])
                raise RuntimeError(data)
            if data["phase"] == phase and check(data):
                assert "mode" not in data and "live" not in data
                print(phase, data["notice"], flush=True)
                return data
        raise TimeoutError(phase)

    try:
        wait("running")
        assert json.loads(config.read_text("utf8")) == {"browser": True, "tray": False}
        import psutil

        owned = psutil.Process(p.pid).children()
        assert len(owned) == 1 and str(root / "serve.py") in owned[0].cmdline()
        owned[0].terminate()
        wait("starting")
        wait("running")
        wait("running", "backup", lambda s: "已备份" in s["notice"])
        assert list(Path(folder).glob("backups/*/ARKHAM.db"))
        wait("stopping", "restart")
        wait("running")
        wait("stopped", "stop")
        wait("running", "start")
        wait("stopped", "stop")
    finally:
        p.stdin.close()
        assert p.wait(40) == 0
