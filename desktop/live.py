"""Build workspace changes for the same static service used in releases."""

import hashlib
import os
from pathlib import Path
import queue
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import traceback
import urllib.request

from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

from prepare import HERE, ROOT, SERVICE, STAGE, backend_sources, ignore_backend

UI = ROOT / "frontend"
API = ROOT / "backend"
CACHE = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".cache")) / "ARKHAM-live-ui"
STAMP = STAGE / "frontend.sha256"
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
FILES = ("vite.config.js", "tsconfig.json", "index.html", "package-lock.json", "package.json")
DIRS = ("src", "static", "scripts")
SERVER = ("backend", "frontend/src", "serve.py", "sharing.py", "alembic.ini", "VERSION", "LICENSE")


def fingerprint(root, entries):
    digest = hashlib.sha256()
    for entry in entries:
        path = root / entry
        for item in sorted(path.rglob("*")) if path.is_dir() else [path]:
            if item.is_file():
                digest.update(item.relative_to(root).as_posix().encode() + b"\0")
                digest.update(hashlib.sha256(item.read_bytes()).digest())
    return digest.hexdigest()


def build_frontend(target):
    # Keep only build inputs in the ASCII-path cache. Never serve its contents.
    CACHE.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        shutil.copy2(UI / name, CACHE / name)
    for name in DIRS:
        for path in (CACHE / name).rglob("*"):
            if path.is_file() and not (UI / path.relative_to(CACHE)).is_file():
                path.unlink()
        shutil.copytree(UI / name, CACHE / name, dirs_exist_ok=True)

    def run(*args):
        subprocess.run(
            args, cwd=CACHE, check=True, creationflags=FLAGS, timeout=300,
            env={**os.environ, "VITE_DEFAULT_LANGUAGE": "zh-CN"},
            stdin=subprocess.DEVNULL, stdout=sys.stderr,
        )

    lock = CACHE / "package-lock.json"
    installed = CACHE / ".installed"
    vite = CACHE / "node_modules/vite/bin/vite.js"
    if not vite.is_file() or not installed.exists() or installed.read_bytes() != lock.read_bytes():
        run("npm.cmd" if os.name == "nt" else "npm", "ci", "--prefer-offline", "--no-audit", "--no-fund")
        shutil.copy2(lock, installed)
    run("node", vite, "build")
    dist = CACHE / "dist"
    if not (dist / "index.html").is_file() or not (dist / "assets").is_dir():
        raise RuntimeError("Missing web build")
    shutil.copytree(dist, target / "frontend/dist")


def check_backend(candidate):
    # Exercise imports and migrations on an empty profile, never on the live data.
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with subprocess.Popen(
        [sys.executable, "-I", "-B", "-X", "utf8", "serve.py", candidate / "profile", str(port)],
        cwd=candidate, stdin=subprocess.PIPE, stdout=subprocess.PIPE, creationflags=FLAGS,
        env={**os.environ, "ARKHAM_TESSDATA": str(SERVICE / "tessdata")},
    ) as proc:
        try:
            result = queue.Queue()
            threading.Thread(target=lambda: result.put(proc.stdout.readline()), daemon=True).start()
            if result.get(timeout=90).strip() != b"READY":
                raise RuntimeError("Backend failed to start")
            local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with local.open(f"http://127.0.0.1:{port}/api/health", timeout=5) as response:
                if response.status != 200:
                    raise RuntimeError("Backend health check failed")
        finally:
            proc.stdin.close()
            try:
                proc.wait(12)
            except subprocess.TimeoutExpired:
                proc.kill()


class Build:
    def __init__(self, folder):
        self.folder = folder
        self.done = threading.Event()
        self.backend = False
        self.paths = []

    def prepare(self):
        backend_sources(self.folder)
        self.backend = fingerprint(self.folder, SERVER) != fingerprint(SERVICE, SERVER)
        if self.backend:
            for module in (self.folder / "backend").rglob("*.py"):
                compile(module.read_bytes(), str(module), "exec")
            check_backend(self.folder)
            self.paths.extend(SERVER)
        key = fingerprint(UI, FILES + DIRS)
        current = fingerprint(SERVICE, ["frontend/dist/index.html"])
        if not STAMP.exists() or STAMP.read_text() != key + current:
            build_frontend(self.folder)
            self.paths.append("frontend/dist")
            current = fingerprint(self.folder, ["frontend/dist/index.html"])
        self.stamp = key + current

    def install(self):
        # The candidate and service are on the same volume. Keep the previous
        # tree until every replacement succeeds, including on Windows file locks.
        replaced = []
        try:
            for name in self.paths:
                old = self.folder / "previous" / name
                old.parent.mkdir(parents=True, exist_ok=True)
                dest = SERVICE / name
                if dest.exists():
                    dest.rename(old)
                replaced.append((dest, old))
                (self.folder / name).rename(dest)
            STAMP.write_text(self.stamp)
        except Exception:
            for dest, old in reversed(replaced):
                if dest.exists():
                    dest.rename(self.folder / dest.relative_to(SERVICE))
                if old.exists():
                    old.rename(dest)
            raise


class Changes(FileSystemEventHandler):
    def __init__(self):
        self.pending = threading.Event()
        self.pending.set()  # Include edits made while ARKHAM was closed.

    def on_any_event(self, event):
        if event.event_type not in ("created", "modified", "moved", "deleted"):
            return
        if event.is_directory and event.event_type == "modified":
            return
        for name in (event.src_path, getattr(event, "dest_path", "")):
            path = Path(name)
            if path.is_relative_to(API):
                parts = path.relative_to(API).parts
                if not ignore_backend("", parts):
                    self.pending.set()
            elif path.is_relative_to(UI):
                rel = path.relative_to(UI)
                if rel.parts and (rel.parts[0] in DIRS or str(rel) in FILES):
                    self.pending.set()
            elif path in (ROOT / "alembic.ini", ROOT / "VERSION", ROOT / "LICENSE",
                          HERE / "serve.py", HERE / "sharing.py"):
                self.pending.set()


def watch(commands, shutdown):
    observer = Observer()
    changes = Changes()
    try:
        for folder in (ROOT, HERE, UI, API):
            observer.schedule(changes, str(folder), recursive=folder in (UI, API))
        observer.start()
        while not shutdown.is_set():
            if not changes.pending.wait(0.5):
                continue
            changes.pending.clear()
            if shutdown.wait(1.0) or changes.pending.is_set():
                continue
            try:
                with tempfile.TemporaryDirectory(dir=STAGE, prefix="build-") as temp:
                    build = Build(Path(temp))
                    build.prepare()
                    if changes.pending.is_set() or shutdown.is_set():
                        continue
                    commands.put(("built", build))
                    while not build.done.wait(0.5):
                        if shutdown.is_set():
                            return
            except Exception:
                traceback.print_exc()
                commands.put(("buildError", "自动构建失败，保留原版本。请查看 manager.log。"))
    except Exception:
        traceback.print_exc()
        commands.put(("buildError", "无法监听项目改动，请查看 manager.log。"))
    finally:
        observer.stop()
        if observer.is_alive():
            observer.join()
