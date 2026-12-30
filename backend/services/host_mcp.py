"""Ephemeral, single-branch MCP grants. Only the normal turn pipeline commits results."""
import asyncio
import json
import secrets
import time
from uuid import uuid4

from fastapi import HTTPException, Response

from . import host_context, host_flow, host_output, keeper_store

pairs = {}


class Bridge:
    desktop = False
    auto_host = False

    def accepts(self, auth):
        return secrets.compare_digest(auth, ("Bearer " + self.secret).encode())

    def __init__(self, user, branch):
        self.owner = user.id, user.session_id, branch
        self.id = str(uuid4())
        self.secret = secrets.token_urlsafe(32)
        self.expires = time.monotonic() + 600
        self.lock = asyncio.Lock()
        self.ready = asyncio.Event()
        self.seat = self.job = None
        self.submitted = None
        pairs[self.id] = self
        self.timer = asyncio.get_running_loop().call_later(600, self.expire)

    def expire(self):
        if not self.seat:
            self.close()

    def bind(self, seat):
        self.timer.cancel()
        self.seat = seat
        self.expires = seat.deadline

    def close(self):
        self.timer.cancel()
        pairs.pop(self.id, None)
        self.seat = self.job = None
        self.ready.set()

    async def turn(self, payload, instructions):
        self.answer = asyncio.get_running_loop().create_future()
        self.cache = {}
        self.job = dict(turn=str(uuid4()), instructions=instructions, context=json.loads(payload),
                        output=host_output.PUBLIC if self.seat.query else host_output.STORY)
        self.ready.set()
        try:
            return await self.respond()
        finally:
            self.job = None
            self.ready.clear()
            self.cache.clear()

    async def respond(self):
        return await asyncio.wait_for(self.answer, 300)

    async def verify(self, seat, turn):
        from ..routers import table_data, table_host

        if not seat or not isinstance(turn, str) or len(turn) != 36:
            return {"error": "请在已授权的原分支查询回合编号"}

        def read():
            table_host.validate_session(seat.user)
            if table_data.scope(seat.user)["generation"] != seat.generation:
                return "unconfirmed"
            return keeper_store.receipt(table_data.connect, self.owner[0], self.owner[2],
                                        seat.module, seat.generation, turn)

        status = await asyncio.to_thread(read)
        if self.seat is not seat or time.monotonic() >= self.expires:
            return {"error": "授权已失效"}
        if status == "unconfirmed" and self.submitted and self.submitted[0] == turn and seat.current:
            status = "submitted" if seat.journal.mcp_turn == turn else status
        if self.job and self.job["turn"] == turn and not self.answer.done():
            status = "open"
        return dict(turn=turn, status=status, next={
            "open": "仍在处理，按原回合继续",
            "submitted": "正在复核，稍后核对回执，勿重新结算",
            "staged": "已暂存，等待跑团桌保存。断线时恢复原回应，勿重新结算",
            "saved": "已写入分支，等待下一行动",
            "unconfirmed": "未能确认，请在原分支核对待处理行动和存档，不要重复执行",
        }[status])

    def offer(self, args, seat, job):
        if args.get("turn", job["turn"]) != job["turn"]:
            return {"error": "行动编号已变化"}
        pause = host_flow.stop(seat)
        remaining = max(0, host_flow.MAX_ACTIONS - len(self.cache))
        available = [name for name in seat.tools if host_flow.allowed(name, pause)] if remaining else []
        if "tool" in args:
            if "turn" not in args or args["tool"] not in available:
                return {"error": "请提供当前 turn 和可用动作名"}
            return dict(turn=job["turn"], tools=[seat.tools[args["tool"]]])
        data = job["context"]
        if self.cache and not seat.query:
            # Context is the original input. Never re-run a turn to refresh a tool catalog.
            data = dict(data, workflow=host_flow.guidance(seat, data), world=seat.world.status())
        if not remaining:
            data = dict(data, workflow=dict(host_flow.limit(), recommended=[]))
        names = available if args.get("catalog") == "full" else data["workflow"]["recommended"]
        return dict(job, context=data, available=available, tools=[seat.tools[n] for n in names if n in available],
                    remaining=remaining)

    async def call(self, name, args, snapshot):
        if name == "arkham_wait":
            if "receipt" in args and set(args) - {"receipt", "seconds"}:
                return {"error": "回执查询不能同时领取行动"}
            if set(args) - {"seconds", "catalog", "turn", "tool", "receipt"} or args.get("catalog", "recommended") not in ("recommended", "full"):
                return {"error": "请核对领取参数"}
            seconds = args.get("seconds", 15)
            if type(seconds) is not int or not 0 <= seconds <= 20:
                return {"error": "seconds 应为 0 至 20"}
            if seconds and not ({"receipt", "turn", "tool"} & args.keys()) and not self.ready.is_set():
                try:
                    await asyncio.wait_for(self.ready.wait(), seconds)
                except TimeoutError:
                    pass
        async with self.lock:
            seat, job = self.seat, self.job
            if pairs.get(self.id) is not self or time.monotonic() >= self.expires:
                return {"error": "授权已失效"}
            if name == "arkham_wait" and "receipt" in args:
                return await self.verify(seat, args["receipt"])
            if name == "arkham_finish" and self.submitted and args.get("turn") == self.submitted[0]:
                if self.submitted[1] != args:
                    return {"error": "回合已提交，不可修改。请查询原回执"}
                return await self.verify(seat, args["turn"])
            if not job or self.answer.done():
                return {"status": "waiting"} if name == "arkham_wait" else {"error": "没有待处理行动"}
            generation, _, _ = await asyncio.to_thread(snapshot, seat.user, seat.command)
            if (generation != seat.generation or self.job is not job or self.answer.done()
                    or time.monotonic() >= self.expires):
                return {"error": "行动或授权已变化"}
            if name == "arkham_wait":
                return job if self.auto_host else self.offer(args, seat, job)
            if args.get("turn") != job["turn"]:
                return {"error": "行动编号已变化"}
            if name == "arkham_finish":
                raw = json.dumps({k: v for k, v in args.items() if k != "turn"}, ensure_ascii=False)
                try:
                    text, _ = host_output.unpack(raw, seat.query, team=bool(seat.team))
                    entries = host_context.entries(seat.module_data) if seat.query else seat.entries
                    host_output.reject_private_copy(text, entries, seat.encounter.state, seat.previous_notes)
                except HTTPException:
                    return {"error": "回应格式或公开范围不符，请按 output 修正后重新提交，不要重复执行动作"}
                seat.journal.mcp_turn = job["turn"]
                self.submitted = job["turn"], args
                self.answer.set_result(raw)
                self.ready.clear()
                return {"status": "submitted", "receipt": job["turn"], "next": "用 arkham_wait 的 receipt 核对最终保存状态"}
            if name != "arkham_action" or set(args) != {"turn", "request", "name", "arguments"}:
                return {"error": "未知工具或参数"}
            key = args["request"]
            if not isinstance(key, str) or not 1 <= len(key) <= 128 or not isinstance(args["name"], str):
                return {"error": "无效的请求编号或工具名"}
            cache = self.cache
            if key in cache:
                old, result = cache[key]
                return result if old == args else {"error": "请求编号已使用"}
            if len(cache) >= host_flow.MAX_ACTIONS:
                return host_flow.receipt(seat, args["name"], {"error": "本轮工具已达上限"}, 0)
            cache[key] = args, {"error": "操作未确认，请核对"}
            result = await seat.dispatch(args["name"], args["arguments"])
            if self.job is not job or self.answer.done():
                return {"error": "行动已结束"}
            result = host_flow.receipt(seat, args["name"], result, host_flow.MAX_ACTIONS-len(cache))
            cache[key] = args, result
            return result


def pending(user, branch, pair_id):
    bridge = pairs.get(str(pair_id))
    if (not bridge or bridge.seat or bridge.owner != (user.id, user.session_id, branch)
            or time.monotonic() >= bridge.expires):
        raise HTTPException(409, "配对已失效，请重新生成密钥。")
    return bridge


def server(bridge, snapshot):
    from mcp import types
    from mcp.server.lowlevel import Server

    async def listing(ctx, params):
        from .desk_protocol import host_definitions, definitions

        extra = definitions() if bridge.desktop else []
        return types.ListToolsResult.model_validate({"tools": extra + host_definitions()})

    async def call(ctx, params):
        try:
            result = await bridge.call(params.name, params.arguments or {}, snapshot)
        except (HTTPException, TypeError, ValueError, KeyError):
            result = {"error": "请核对授权、行动和参数格式"}
        from .prep_visual import blocks
        visual=params.name=="arkham_preparation" and (params.arguments or {}).get("action") in ("visual_view","map_view")
        return types.CallToolResult.model_validate(dict(
            content=blocks(result) if visual else [dict(type="text", text=json.dumps(result, ensure_ascii=False))],
            isError=isinstance(result, dict) and "error" in result))

    return Server("arkham-dm", on_list_tools=listing, on_call_tool=call,
                  instructions="仅在用户授权主持时循环调用 arkham_wait，先读 context.workflow。tools 为推荐动作，按 turn 和 tool 可查其余参数。按 instructions 主持，"
                  "通过 arkham_finish 交回结果。不要在客户端展示秘密。授权失效时停止。")


class LocalMCPResponse(Response):
    def __init__(self, request):
        super().__init__()
        if not request.scope.get("arkham.host_mcp") or "origin" in request.headers:
            raise HTTPException(403)
        self.auth = request.headers.get("authorization", "").encode()

    async def __call__(self, scope, receive, send):
        from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
        from mcp.server.transport_security import TransportSecuritySettings

        # The desktop listener has already checked the exact loopback address and port.
        manager = StreamableHTTPSessionManager(
            self.make_server(), stateless=True, json_response=True,
            security_settings=TransportSecuritySettings(enable_dns_rebinding_protection=False),
            max_request_body_size=131072)
        async with manager.run():
            await manager.handle_request(scope, receive, send)


class MCPResponse(LocalMCPResponse):
    def __init__(self, request, snapshot):
        super().__init__(request)
        self.bridge = next((b for b in pairs.values() if time.monotonic() < b.expires
                            and b.accepts(self.auth)), None)
        if not self.bridge and request.scope.get("arkham.host_mcp"):
            from . import desk_mcp

            self.bridge = desk_mcp.claim_local(self.auth)
        if not self.bridge:
            raise HTTPException(401, headers={"WWW-Authenticate": "Bearer"})
        self.snapshot = snapshot

    def make_server(self):
        return server(self.bridge, self.snapshot)
