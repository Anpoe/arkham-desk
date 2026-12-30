"""Local service controller. One owner, one child, no network administration API."""

import json
import os
from pathlib import Path
import plistlib
import queue
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
from contextlib import closing

import psutil

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # Bundled Python runs with -I.
ROOT = Path.cwd()
HOME = Path(sys.argv[1])
EXE = Path(sys.argv[2])
WIN = sys.platform == "win32"
WORKSPACE = "--workspace" in sys.argv
TEST = "--smoke" in sys.argv
PORT = 19489 if TEST else 19481
URL = f"http://127.0.0.1:{PORT}"
VERSION = (ROOT / "VERSION").read_text().strip()
CONFIG = HOME / "panel.json"
LOG = HOME / "service.log"
AGENT = Path.home() / "Library/LaunchAgents/com.anpoe.arkham.plist"
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
COMMANDS = queue.Queue()
LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))
SHARES = ("lan", "cloud")
PREFERENCES = dict(browser=False, tray=True, lanEnabled=False, auto=False)


def open_path(path):
    if TEST:
        return
    if WIN:
        os.startfile(str(path))
    else:
        subprocess.Popen(["/usr/bin/open", str(path)], stdin=subprocess.DEVNULL, stdout=sys.stderr)


def startup(enable=None):
    if TEST:
        return bool(enable)
    if WIN:
        import winreg

        with winreg.CreateKey(
            winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run"
        ) as key:
            value = f'"{EXE}" --background'
            if enable is True:
                winreg.SetValueEx(key, "ARKHAM", 0, winreg.REG_SZ, value)
            try:
                if winreg.QueryValueEx(key, "ARKHAM")[0] == value:
                    if enable is not False:
                        return True
                    winreg.DeleteValue(key, "ARKHAM")
            except FileNotFoundError:
                pass
            return False
    if enable is True:
        AGENT.parent.mkdir(parents=True, exist_ok=True)
        AGENT.write_bytes(
            plistlib.dumps(
                dict(
                    Label="com.anpoe.arkham",
                    ProgramArguments=[str(EXE), "--background"],
                    RunAtLoad=True,
                )
            )
        )
    elif enable is False:
        AGENT.unlink(missing_ok=True)
    if not AGENT.exists():
        return False
    return plistlib.loads(AGENT.read_bytes()).get("ProgramArguments") == [str(EXE), "--background"]


def backup():
    base = HOME / "backups"
    dest = base / time.strftime("%Y%m%d-%H%M%S")
    temp = base / f".pending-{time.time_ns()}"
    temp.mkdir(parents=True, mode=0o700)
    data = HOME / "data"
    try:
        if not any((data / name).exists() for name in ("ARKHAM.db", "grimoire.db")):
            raise RuntimeError("尚未初始化资料库")
        for name in ("ARKHAM.db", "grimoire.db", "table.sqlite3"):
            path = data / name
            if path.exists():
                with (
                    closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as src,
                    closing(sqlite3.connect(temp / name)) as dst,
                ):
                    src.backup(dst, pages=512)
                    if dst.execute("pragma quick_check").fetchone() != ("ok",):
                        raise RuntimeError("数据库检查未通过")
        for path in [data / "secret_key", *data.glob(".table-*.enc")]:
            if path.is_file():
                shutil.copy2(path, temp)
        temp.rename(dest)
    except Exception:
        shutil.rmtree(temp, ignore_errors=True)
        raise
    return f"数据库及密钥已备份 · {dest.name}"


def update():
    req = urllib.request.Request(
        "https://api.github.com/repos/Anpoe/arkham-desk/releases/latest",
        headers={"User-Agent": "ARKHAM/" + VERSION},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            tag = json.load(r)["tag_name"].lstrip("v")
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return "未找到可访问的正式发布版本"
        raise
    if not re.fullmatch(r"\d+\.\d+\.\d+", tag):
        return "无法识别发布版本"
    if tuple(map(int, tag.split("."))) > tuple(map(int, VERSION.split("."))):
        return "发现新版本 v" + tag
    return "已是最新版本"


def healthy():
    try:
        with LOCAL.open(URL + "/api/health", timeout=1.5) as r:
            return json.load(r).get("checks", {}).get("database") == "ok"
    except (OSError, ValueError):
        return False


def available():
    with socket.socket() as sock:
        if WIN:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", PORT))
            return True
        except OSError:
            return False


def legacy_launcher():
    if WIN and WORKSPACE and not TEST:
        for proc in psutil.process_iter(["name"]):
            try:
                if (
                    proc.info["name"].lower() == "pythonw.exe"
                    and str(HERE / "browser.py") in proc.cmdline()
                ):
                    if Path(proc.exe()).samefile(sys.executable):
                        return proc
            except (psutil.Error, OSError, AttributeError):
                continue
    return None


def read_commands():
    for line in sys.stdin:
        COMMANDS.put(line.strip())
    COMMANDS.put("quit")


class Manager:
    def __init__(self):
        prefs = PREFERENCES.copy()
        saved = {}
        if CONFIG.exists():
            try:
                saved = json.loads(CONFIG.read_text("utf8"))
                for key in prefs:
                    if isinstance(saved.get(key), type(prefs[key])):
                        prefs[key] = saved[key]
            except (ValueError, AttributeError):
                traceback.print_exc()
        # Older profiles kept autostart only in the OS registration.
        migrate = not isinstance(saved, dict) or not isinstance(saved.get("auto"), bool)
        warning = ""
        try:
            registered = startup()
            if migrate:
                prefs["auto"] = registered
            elif prefs["auto"] != registered:
                startup(prefs["auto"])
        except (OSError, ValueError, plistlib.InvalidFileException):
            traceback.print_exc()
            warning = "无法读取或恢复开机启动设置，请检查系统启动项。"
        self.state = dict(
            **prefs,
            smoke=TEST,
            legacy=False,
            buildError=warning,
            phase="stopped",
            url=URL,
            version=VERSION,
            error="",
            notice="",
            job="",
            memory=0,
            uptime=0,
            lan=dict(phase="off"),
            cloud=dict(phase="off"),
        )
        self.proc = None
        self.started = self.check = self.failed = self.retries = 0
        self.pending_open = False
        self.last_play = None
        self.restore_lan = False
        if not warning and (migrate or "mode" in saved):
            try:
                self.save()
            except OSError:
                traceback.print_exc()
                self.state["buildError"] = "无法保存面板设置，请检查资料目录权限。"

    def publish(self):
        print(json.dumps(self.state), flush=True)

    def save(self):
        temp = CONFIG.with_suffix(".tmp")
        temp.write_text(json.dumps({k: self.state[k] for k in PREFERENCES}), "utf8")
        temp.replace(CONFIG)

    def start(self, opening=None):
        if self.proc:
            return
        self.state.update(phase="starting", legacy=False, error="", notice="")
        self.publish()
        if not available():
            if legacy_launcher():
                self.state.update(phase="error", legacy=True, error="旧版网页服务正在运行。")
                return
            self.state.update(
                phase="error", error=f"端口 {PORT} 正被占用。请先退出旧服务，再启动。"
            )
            return
        if LOG.exists() and LOG.stat().st_size > 8_000_000:
            LOG.replace(HOME / "service.previous.log")
        with LOG.open("ab") as log:
            log.write(time.strftime("\n--- %Y-%m-%d %H:%M:%S ---\n").encode())
            log.flush()
            self.proc = subprocess.Popen(
                [sys.executable, "-I", "-B", "-X", "utf8", ROOT / "serve.py", HOME, str(PORT)],
                cwd=ROOT,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=log,
                creationflags=FLAGS,
            )
        self.started = time.monotonic()
        self.failed = 0
        self.pending_open = self.state["browser"] if opening is None else opening
        self.restore_lan = self.state["lanEnabled"]
        proc = self.proc

        def ready():
            if proc.stdout.readline().strip() == b"READY":
                COMMANDS.put(("ready", proc))
                for line in proc.stdout:
                    try:
                        status = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(status, dict) and len(status) == 1 and next(iter(status)) in SHARES:
                        COMMANDS.put(("sharing", (proc, status)))

        threading.Thread(target=ready, daemon=True).start()

    def stop(self):
        for kind in SHARES:
            self.state[kind] = dict(phase="off")
        if self.proc:
            self.state["phase"] = "stopping"
            self.publish()
            self.proc.stdin.close()
            try:
                self.proc.wait(22)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
            self.proc = None
        self.state.update(phase="stopped", memory=0, uptime=0, error="")

    def tick(self):
        if not self.proc:
            return
        elapsed = time.monotonic() - self.started
        if self.proc.poll() is not None or (self.state["phase"] == "starting" and elapsed > 120):
            self.stop()
            if self.retries < 2:
                self.retries += 1
                self.start(self.pending_open)
                self.state["notice"] = f"正在自动恢复 · {self.retries}/2"
            else:
                self.state.update(phase="error", error="启动失败或服务异常退出，请查看运行日志。")
            return
        if self.state["phase"] == "starting":
            return
        if time.monotonic() >= self.check:
            self.check = time.monotonic() + 4
            if not healthy():
                self.failed += 1
                self.state["phase"] = "waiting"
                if self.failed >= 6:
                    self.stop()
                    if self.retries < 2:
                        self.retries += 1
                        self.start(self.pending_open)
                    else:
                        self.state.update(phase="error", error="健康检查失败，请查看运行日志。")
                return
            self.failed = 0
            self.state["phase"] = "running"
            if self.state["notice"].startswith("正在自动恢复"):
                self.state["notice"] = "服务已自动恢复"
            if elapsed > 300:
                self.retries = 0
            if self.restore_lan:
                self.restore_lan = False
                self.share("lan")
            if self.pending_open:
                target = self.pending_open
                self.pending_open = False
                if isinstance(target, str):
                    self.open_play(target)
                else:
                    open_path(URL)
        self.state["uptime"] = int(elapsed)
        try:
            proc = psutil.Process(self.proc.pid)
            self.state["memory"] = (
                sum(p.memory_info().rss for p in [proc, *proc.children(recursive=True)]) // 1048576
            )
        except psutil.Error:
            pass

    def share(self, action):
        kind = action.removeprefix("stop-")
        current = self.state[kind]["phase"]
        if not self.proc:
            return
        if action == kind:
            if current != "off" or self.state["phase"] != "running":
                return
            with LOCAL.open(URL + "/api/auth/status", timeout=3) as response:
                if not json.load(response).get("initialized"):
                    self.state["error"] = "请先在本机打开 ARKHAM 并创建管理员账号。"
                    return
            self.state[kind] = dict(phase="starting")
        elif current not in ("off", "stopping"):
            self.state[kind] = dict(phase="stopping")
        else:
            return
        self.proc.stdin.write((action + "\n").encode("ascii"))
        self.proc.stdin.flush()

    def job(self, action):
        if self.state["job"]:
            return
        self.state.update(job=action, notice="")

        def work():
            try:
                msg = update() if action == "update" else backup()
                if action == "release":
                    open_path("https://github.com/Anpoe/arkham-desk/releases/latest")
                COMMANDS.put(("notice", msg))
            except Exception:
                traceback.print_exc()
                COMMANDS.put(
                    (
                        "error",
                        "更新检查失败，请检查网络。"
                        if action == "update"
                        else "备份失败，请检查目录权限与可用空间。",
                    )
                )

        threading.Thread(target=work).start()

    def open_play(self, target):
        now = time.monotonic()
        if self.last_play and self.last_play[0] == target and now - self.last_play[1] < 3:
            return
        open_path(URL + target)
        self.last_play = target, now

    def action(self, action):
        s = self.state
        if isinstance(action, tuple):
            k, v = action
            if k == "ready":
                if v is self.proc:
                    s["phase"] = "waiting"
                    self.check = 0
            elif k == "sharing":
                proc, status = v
                kind, info = next(iter(status.items()))
                if proc is not self.proc or (
                    s[kind]["phase"] == "stopping" and info["phase"] != "off"
                ):
                    return
                if info.get("url"):
                    pattern = (
                        r"https://[a-z0-9-]{1,63}\.trycloudflare\.com"
                        if kind == "cloud"
                        else rf"http://[0-9.]+:{PORT}"
                    )
                    if not re.fullmatch(pattern, info["url"]):
                        self.share("stop-" + kind)
                        s["error"] = "无法验证访问地址，已停止共享。"
                        return
                s[kind] = info
                if kind == "lan" and info["phase"] == "active":
                    info["restored"] = s["lanEnabled"]
                    if not s["lanEnabled"]:
                        s["lanEnabled"] = True
                        self.save()
                if info.get("error"):
                    s["error"] = info["error"]
                elif kind == "cloud" and info["phase"] == "active":
                    open_path(info["url"])
            elif k == "built":
                restart = v.backend and self.proc is not None
                opening = self.pending_open
                try:
                    if restart:
                        self.stop()
                    v.install()
                    s["buildError"] = ""
                except Exception:
                    traceback.print_exc()
                    s["buildError"] = "更新未完成，请查看 manager.log。"
                finally:
                    v.done.set()
                    if restart:
                        self.start(opening)
            elif k == "buildError":
                s[k] = v
            else:
                s.update(job="", notice="")
                s[k] = v
            return
        s.update(error="", notice="")
        if action.startswith("play:"):
            from host_launch import play_path

            target = play_path(action)
            if not self.proc:
                self.last_play = None
                self.retries = 0
                self.start(target)
            elif s["phase"] == "running":
                self.open_play(target)
            else:
                self.pending_open = target
        elif action in ("start", "restart", "stop", "open"):
            self.retries = 0
            if action == "open" and self.proc:
                if s["phase"] == "running":
                    open_path(URL)
                else:
                    self.pending_open = True
                return
            if action not in ("start", "open"):
                self.stop()
            if action != "stop":
                self.start(True if action == "open" else None)
        elif action == "takeover":
            old = legacy_launcher()
            if old:
                self.state.update(phase="stopping", legacy=False)
                self.publish()
                (HOME / "browser.request").write_text("stop")
                old.wait(30)
            self.start()
        elif action in ("browser", "tray"):
            s[action] = not s[action]
            self.save()
        elif action == "auto":
            previous = s["auto"]
            s["auto"] = startup(not previous)
            try:
                self.save()
            except OSError:
                s["auto"] = startup(previous)
                raise
        elif action in ("folder", "logs", "backups"):
            path = {"folder": HOME, "logs": LOG, "backups": HOME / "backups"}[action]
            if action == "logs":
                path.touch(exist_ok=True)
            else:
                path.mkdir(exist_ok=True)
            open_path(path)
        elif action in ("update", "backup", "release"):
            self.job(action)
        elif action in ("lan", "stop-lan", "cloud", "stop-cloud"):
            self.share(action)
            if action == "stop-lan":
                self.restore_lan = False
                s["lanEnabled"] = False
                self.save()
        elif action in ("open-cloud", "open-lan", "copy", "copy-lan", "copy-cloud"):
            address = URL if action == "copy" else s[action.split("-")[1]].get("url")
            if not address:
                return
            if action.startswith("open-"):
                open_path(address)
                return
            subprocess.run(
                ["clip.exe"] if WIN else ["/usr/bin/pbcopy"],
                input=address.encode(),
                check=True,
                stdout=sys.stderr,
                creationflags=FLAGS,
            )
            s["notice"] = "地址已复制"

    def run(self):
        COMMANDS.put("start")
        threading.Thread(target=read_commands, daemon=True).start()
        shutdown = threading.Event()
        if WORKSPACE and not TEST:
            from live import watch

            threading.Thread(target=watch, args=(COMMANDS, shutdown), daemon=True).start()
        try:
            while True:
                try:
                    try:
                        cmd = COMMANDS.get(timeout=1)
                    except queue.Empty:
                        cmd = None
                    if cmd == "quit":
                        break
                    if cmd:
                        self.action(cmd)
                    self.tick()
                except Exception:
                    traceback.print_exc()
                    if not self.proc:
                        self.state["phase"] = "error"
                    self.state["error"] = "操作失败，请查看资料目录中的 manager.log。"
                self.publish()
        finally:
            shutdown.set()
            self.stop()


if __name__ == "__main__":
    Manager().run()
