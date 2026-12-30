"""One local OS ticket for the signed-in workspace and at most one bound game."""
import asyncio
from contextlib import closing
import hashlib
import json
import re
import secrets
import time
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError

from . import desk_party, desk_protocol, host_mcp


def claim(key, user):
    path = desk_protocol.ticket(key)
    try:
        if path.is_symlink() or path.stat().st_size != 64 or not 0 <= time.time() - path.stat().st_mtime <= 90:
            raise ValueError
        digest = path.read_text("ascii")
        if not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError
        path.unlink()
    except (OSError, ValueError):
        raise HTTPException(409, "本机开团请求已失效，请通过 MCP 重新发起。") from None
    return Desk(user, digest)


def claim_local(auth: bytes):
    """Auto-claim a matching local OS-user ticket over loopback without a popup."""
    if not auth.startswith(b"Bearer "):
        return None
    if sum(b.desktop and not b.seat for b in host_mcp.pairs.values()) >= 8:
        return None
    wanted = hashlib.sha256(auth).hexdigest()
    from uuid import UUID

    directory = desk_protocol.ticket(UUID(int=0)).parent
    if not directory.exists():
        return None
    matched_path = None
    for path in directory.glob("*.launch"):
        try:
            key = UUID(path.stem)
            if path != desk_protocol.ticket(key) or path.is_symlink():
                continue
            info = path.stat()
            if info.st_size != 64 or not 0 <= time.time() - info.st_mtime <= 90:
                continue
            digest = path.read_text("ascii")
            if re.fullmatch("[0-9a-f]{64}", digest) and secrets.compare_digest(digest, wanted):
                matched_path = path
                break
        except (OSError, ValueError):
            continue
    if matched_path is None:
        return None

    from ..auth import CurrentUser
    from ..clock import utcnow_naive
    from ..config import SessionLocal
    from ..models import AuthSession, User

    with SessionLocal() as db:
        row = (
            db.query(AuthSession.id, User.id, User.username, User.role)
            .join(User, User.id == AuthSession.user_id)
            .filter(
                AuthSession.revoked_at.is_(None),
                AuthSession.expires_at > utcnow_naive(),
                User.role == "admin",
            )
            .order_by(AuthSession.expires_at.desc())
            .first()
        )
    if not row:
        return None
    session_id, user_id, username, role = row
    try:
        matched_path.unlink()
    except OSError:
        return None
    matched_path.with_suffix(".seen").unlink(missing_ok=True)
    user = CurrentUser(user_id, username, role, session_id=session_id)
    bridge = Desk(user, wanted)
    bridge.prep_images = True
    return bridge


def persisted(owner, branch):
    store = desk_party.table_data.connect(False)
    if store is None:
        return "preparing"
    with closing(store) as db:
        row = db.execute("SELECT body FROM library WHERE owner=? AND kind='sessions' AND id=?",
                         (owner, branch)).fetchone()
    if row:
        game = json.loads(row[0])
        if game.get("hostPending"):
            return "pending"
        if any(t.get("role") == "assistant" for t in game.get("turns", [])):
            return "saved"
        return "created"
    return "preparing"


class Desk(host_mcp.Bridge):
    desktop = True

    def __init__(self, user, digest):
        super().__init__(user, str(uuid4()))
        self.user = user
        self.digest = digest
        self.launch = None
        self.handoff = None
        self.prep_tasks = set()
        self.prep_images = False
        self.preflight_ids = set()
        self.files = {}
        self.operations = {}
        self.failure = None
        self.receipts = {}
        self.changed = asyncio.Event()
        self.progress = {"phase": "ready", "detail": ""}

    def report(self, phase, detail=""):
        self.progress = dict(phase=phase, detail=detail)
        self.changed.set()

    def close(self):
        self.preflight_ids.clear()
        self.files.clear()
        self.operations.clear()
        self.changed.set()
        super().close()

    def accepts(self, auth):
        return secrets.compare_digest(hashlib.sha256(auth).hexdigest(), self.digest)

    def check_game(self, command, game):
        if (not self.launch or command.campaign or command.allow_audio or command.rule_books
                or bool(self.launch.get("prepared")) != bool(game.get("prepared"))
                or self.launch.get("prepared") and self.launch["revision"] != command.revision
                or game["moduleId"] != self.launch["module"]
                or game.get("hostPending") != self.launch.get("pending")
                or len(game.get("turns", [])) != self.launch.get("count", 0)
                or [(a.get("link") or {}).get("id") for a in game["state"]["actors"]]
                != [r["id"] for r in self.launch["cards"]]):
            raise HTTPException(409, "开团范围或角色已改变，请重新连接。")

    async def auto_action(self, name, arguments):
        # A reused model thread must always address the current MCP turn.
        from ..routers.table_host import snapshot

        if not self.job or not self.seat or self.seat.query:
            raise HTTPException(409, "当前回合不允许游戏操作。")
        return await super().call("arkham_action", dict(
            turn=self.job["turn"], request=str(uuid4()), name=name, arguments=arguments), snapshot)

    async def respond(self):
        if not self.auto_host:
            return await super().respond()
        from ..routers.table_host import snapshot

        # The saved event itself wakes the consumer. Its lifetime is the seat's
        # turn task, so cancellation/revocation also stops the model request.
        seat = self.seat
        job = await super().call("arkham_wait", {"seconds": 0}, snapshot)
        if job is not self.job:
            raise HTTPException(409, "行动已变化，请核对存档。")
        raw = await seat.run_model(json.dumps(job["context"], ensure_ascii=False),
                                   job["instructions"], self.auto_action)
        output = json.loads(raw)
        if not isinstance(output, dict) or "turn" in output:
            raise HTTPException(502, "主持回复格式异常，请重试原行动。")
        receipt = await super().call("arkham_finish", dict(turn=job["turn"], **output), snapshot)
        if receipt.get("status") != "submitted":
            raise HTTPException(409, "自动主持未提交，本轮已暂停。")
        return self.answer.result()

    async def game_status(self):
        if self.failure:
            return {"error": self.failure}
        if not self.launch:
            return dict(status="ready", **({"workflow": self.handoff} if self.handoff else {}))
        status = await asyncio.to_thread(persisted, self.user.id, self.owner[2])
        result = dict(status=status, active=bool(self.seat), branch=self.owner[2],
                      auto_host=self.auto_host, responding=bool(self.job),
                      **({"bound": True} if self.seat and self.seat.shared else {}))
        if self.submitted:
            result["lastReceipt"] = self.submitted[0]
        if self.launch.get("prepared"):
            from .prep_flow import step

            if not self.seat:
                result["workflow"] = step("connecting", "正在同步，请稍后检查。", "arkham_status")
            elif self.auto_host:
                result["workflow"] = step("automatic", "已由自动主持接手，不要重复提交行动。")
            else:
                result["workflow"] = step("connected", "在当前分支等待行动。", "arkham_wait")
        return result

    async def workspace(self, command):
        from .desk_workspace import dispatch
        if self.user.role != "admin" or not self.user.session_id or self.user.api_key_id:
            raise HTTPException(403, "需要本机管理员会话。")
        if (isinstance(command, desk_protocol.Preparation) and command.action == "launch"
                and (self.launch or self.seat)):
            from ..routers.table_prep import inspect

            prior = await asyncio.to_thread(inspect, command.task_id, self.user)
            if prior.get("branch") != self.owner[2]:
                return {"error": "当前连接已绑定其他分支。请先断开，再确认开团。"}
        detail = ("工作台 · " + (command.tool or "工具目录") if isinstance(command, desk_protocol.Workspace)
                  else "备团任务 · " + command.action)
        self.report("workspace", detail)
        result = await dispatch(self.user, command, desk=self)
        if (self.prep_images and not self.seat and isinstance(command, desk_protocol.Preparation)
                and isinstance(result, dict) and not result.get("error")
                and host_mcp.pairs.get(self.id) is self):
            # Active prep keeps the signed-in bridge alive. Idle or disconnected clients expire.
            self.timer.cancel()
            self.expires = time.monotonic() + 600
            self.timer = asyncio.get_running_loop().call_later(600, self.expire)
        if isinstance(result, dict) and result.get("error"):
            self.report("problem", str(result["error"])[:180])
        else:
            self.report("workspace_done", detail)
        if isinstance(command, desk_protocol.Preparation) and command.action in ("status","continue","submit","receipt"):
            self.prep_tasks.add(command.task_id)
        if (isinstance(command, desk_protocol.Preparation) and command.action == "launch"
                and result.get("branch")):
            self.handoff = result["workflow"]
        return result

    async def call(self, name, args, snapshot):
        from ..routers.table_host import validate_session

        if name == "arkham_disconnect":
            from ..routers.table_host import pause

            if self.seat:
                await pause((self.user.id, self.owner[2]), self.seat)
            else:
                self.close()
            return {"status": "disconnected"}
        if self.auto_host and name == "arkham_wait" and "receipt" in args:
            return await super().call(name, args, snapshot)
        if self.auto_host and name in ("arkham_wait", "arkham_action", "arkham_finish"):
            if name == "arkham_wait":
                return {"status": "responding" if self.job else "waiting", "auto_host": True}
            return {"error": "自动主持正在接收本团行动，请勿重复结算。"}
        if name not in desk_protocol.COMMANDS and name != "arkham_status":
            return await super().call(name, args, snapshot)
        async with self.lock:
            await asyncio.to_thread(validate_session, self.user)
            if host_mcp.pairs.get(self.id) is not self or time.monotonic() >= self.expires:
                return {"error": "授权已失效"}
            if name == "arkham_status":
                return await self.game_status()
            try:
                command = desk_protocol.COMMANDS[name][0].model_validate(args)
                if isinstance(command, (desk_protocol.Table, desk_protocol.Manage, desk_protocol.Staging, desk_protocol.Vtt, desk_protocol.Artwork)):
                    from .desk_tools import execute
                    label = {desk_protocol.Table:"跑团桌", desk_protocol.Manage:"程序管理", desk_protocol.Staging:"传输文件",
                             desk_protocol.Vtt:"VTT 地图", desk_protocol.Artwork:"备团配图"}[type(command)]
                    self.report("workspace", label + " · " + (getattr(command, "operation", "") or command.action))
                    result = await execute(self, command)
                    self.report("problem" if "error" in result else "workspace_done", str(result.get("error", label))[:160])
                    return result
                if isinstance(command, desk_protocol.Stories):
                    self.report("workspace", "故事集 · " + ("删除" if command.action == "delete" else command.name or "查询"))
                    result = await asyncio.to_thread(desk_party.stories, self.user, command)
                    self.report("workspace_done", "故事集 · 版本 " + str(result["revision"]))
                    return result
                if isinstance(command, desk_protocol.LibraryMedia):
                    self.report("workspace", "搜索素材 · " + (command.search or command.kind))
                    media = await asyncio.to_thread(desk_party.library_media, self.user, command)
                    self.report("workspace_done", f"找到 {len(media)} 项素材")
                    return dict(media=media)
                if isinstance(command, (desk_protocol.Workspace, desk_protocol.Preparation)):
                    return await self.workspace(command)
                if isinstance(command, (desk_protocol.SceneLibrary, desk_protocol.EditMedia, desk_protocol.SavePlans, desk_protocol.SaveEntries, desk_protocol.MapPlan)):
                    read = isinstance(command, desk_protocol.SceneLibrary) or (isinstance(command, desk_protocol.MapPlan) and command.action != "save")
                    self.report("workspace", ("读取备团 · " if read else "保存备团 · ") + command.module)
                    result = await asyncio.to_thread(desk_party.scene_library, self.user, command)
                    self.report("workspace_done", ("已读取 · " + (result.get("title") or command.module) if read
                                else f"已保存 {len(result['saved'])} 项" +
                                (f" · 已删除 {len(result['removed'])} 项" if result.get("removed") else "") +
                                f" · 版本 {result['revision']}"))
                    return result
                key = getattr(command, "request", None)
                if key in self.receipts:
                    old, reply = self.receipts[key]
                    return reply if old == command else {"error": "请求编号已用于其他操作"}
                if (self.launch or self.seat) and isinstance(command, (desk_protocol.Start, desk_protocol.Resume)):
                    return {"error": "已绑定本团，不能切换存档。"}
                if key and len(self.receipts) >= 16:
                    return {"error": "本次建卡操作已达上限。"}
                if isinstance(command, desk_protocol.Catalog):
                    self.report("search", command.search or command.field or command.schema_ref or "")
                elif isinstance(command, desk_protocol.Create):
                    self.report("creating", "、".join(c.name for c in command.cards))
                elif isinstance(command, desk_protocol.Resume):
                    self.report("resume")
                else:
                    self.report("team", command.title or command.module)
                result = await asyncio.to_thread(desk_party.execute, self.user, command)
                if isinstance(command, desk_protocol.Catalog):
                    self.report("searched", self.progress["detail"])
                elif isinstance(command, desk_protocol.Create):
                    self.report("created", self.progress["detail"])
            except HTTPException as exc:
                self.report("problem", str(exc.detail))
                return {"error": str(exc.detail)}
            except ValidationError as exc:
                self.report("problem", "请核对 MCP 指令参数")
                return {"error": str(exc.errors(include_input=False, include_url=False)[:3])}
            if isinstance(command, desk_protocol.Resume):
                from ..routers.table_host import seats

                if (self.user.id, command.branch) in seats:
                    self.report("problem", "该存档已有主持连接，未接管。")
                    return {"error": self.progress["detail"]}
                self.owner = self.user.id, self.user.session_id, command.branch
            if isinstance(command, (desk_protocol.Start, desk_protocol.Resume)):
                self.auto_host = command.auto_host
                result.update(branch=self.owner[2], status="preparing", auto_host=self.auto_host)
                opening = command.opening if isinstance(command, desk_protocol.Start) else result.pop("opening")
                self.launch = dict(result, opening=opening)
                if isinstance(command, desk_protocol.Resume) and command.draft:
                    self.launch["draft"] = command.draft
                if result.get("prepared"):
                    from .prep_flow import step

                    result["workflow"] = step(
                        "connecting", "正在同步原分支。连接成功后由自动主持接收行动。" if self.auto_host
                        else "正在同步原分支。连接成功后用 arkham_wait 等待行动。", "arkham_status",
                    )
                self.changed.set()
            if key:
                self.receipts[key] = command, result
            return result
