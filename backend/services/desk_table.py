"""Owner-only table operations outside an AI turn. Keep all game rules in their existing handlers."""
import asyncio
import json
import time
from uuid import uuid4

from fastapi import HTTPException, Response
from fastapi.encoders import jsonable_encoder

from . import host_mcp, prop_art
from .desk_tools import digest, store


def mutates(action, body):
    if action == "random_tables":
        return body.operation in ("save", "delete", "copy_to_module", "draw")
    if action == "world":
        from ..routers.table_world import WRITES
        return body.action in WRITES
    if action == "exploration":
        return body.action != "load"
    if action == "material":
        return bool(body.approved)
    if action == "prop_art":
        return body.action not in ("read", "status")
    return action == "paint"


async def execute(desk, cmd):
    from ..routers import table_data, table_host, table_maps, table_world

    from . import roll_commands

    models = dict(random_tables=roll_commands.Command, world=table_world.Request, verify=table_data.Change, exploration=table_maps.Prepare,
                  paint=table_maps.Paint, material=table_maps.Material, prop_art=prop_art.ArtCommand)
    action = cmd.action
    if action == "schema":
        schemas = {name: model.model_json_schema() for name, model in models.items()}
        actions = (*table_world.READS,*table_world.WRITES)
        schemas["world"]["properties"]["action"]["enum"] = ["", *actions]
        schemas["world"]["properties"]["args"]["description"] = "按对应动作参数提交。空动作读取分支当前版本与 generation。"
        for name in actions:
            schemas[name] = dict(table_host.WORLD_TOOLS[name]["inputSchema"],description=table_host.WORLD_TOOLS[name]["description"])
        return schemas

    model = models[action]
    if set(cmd.arguments) - model.model_fields.keys():
        raise HTTPException(422, "未知参数，请先核对 arkham_table schema。")
    body = model.model_validate(cmd.arguments)
    if action == "world" and (body.action not in ("", *table_world.READS, *table_world.WRITES) or (body.args and not body.action)):
        raise HTTPException(422, "只支持查看世界记录或手动主持登记。")
    user = desk.user

    def check(actor):
        table_host.validate_session(actor)
        if host_mcp.pairs.get(desk.id) is not desk or time.monotonic() >= desk.expires:
            raise HTTPException(409, "连接已结束。")
        if action == "prop_art" and body.branch:
            seat = table_host.seats.get((actor.id, body.branch))
            if (not seat or desk.seat is not seat or seat.module != body.module
                    or time.monotonic() >= seat.deadline):
                raise HTTPException(409, "需要本连接已绑定的主持分支。")

    async def disconnected():
        await asyncio.to_thread(check, user)
        return False

    if action == "prop_art":
        await asyncio.to_thread(check, user)
    write = mutates(action, body)
    if write:
        if not cmd.request:
            raise HTTPException(422, "写入和生成需要唯一 request。")
        fingerprint = digest(["arkham_table", action, cmd.arguments])
        if cmd.request in desk.operations:
            old, result = desk.operations[cmd.request]
            if old != fingerprint:
                raise HTTPException(409, "请求编号已用于其他操作。")
            return result
        if len(desk.operations) >= 256:
            raise HTTPException(409, "连接回执已满。")
        desk.operations[cmd.request] = fingerprint, dict(error="未收到完整回执，请先核对结果。")

    response = Response()
    if action == "random_tables":
        await asyncio.to_thread(check, user)
        result = await asyncio.to_thread(roll_commands.execute, user, body, cmd.request, desktop=True)
    elif action == "world":
        result = await asyncio.to_thread(table_world.inspect, body, response, user)
    elif action == "verify":
        result = await asyncio.to_thread(table_data.verify, body, user)
    elif action == "exploration":
        result = await table_maps.prepare(body, response, user)
    elif action == "paint":
        result = await table_maps.paint(body, response, user)
    elif action == "material":
        result = await table_maps.material_for_user(body, response, user, disconnected)
    elif action == "prop_art":
        result = await asyncio.to_thread(prop_art.work, body, user, table_data.connect, check)
    else:
        raise HTTPException(422, "未知跑团桌操作。")
    await asyncio.to_thread(check, user)
    result = jsonable_encoder(result)
    payload = json.dumps(result, ensure_ascii=False).encode()
    if len(payload) > 256000:
        result = store(desk, uuid4().hex + ".json", payload)
    if write:
        desk.operations[cmd.request] = fingerprint, result
    return result
