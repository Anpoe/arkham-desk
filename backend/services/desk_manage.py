"""Expose the app's integration-enabled operation registry to a verified desktop session."""
import json
from urllib.parse import quote
from uuid import uuid4

import httpx
from fastapi import FastAPI, HTTPException

from .. import api_keys
from ..auth import get_current_user
from ..route_table import endpoint_routes
from .desk_tools import LIMIT, digest, store, staged_json


DESKTOP_EXTRA_GROUPS = (
    ("/api/campaigns/hosting/", "campaigns"),
    ("/api/campaigns/{campaign_id}/hosting", "campaigns"),
    ("/api/campaigns/{campaign_id}/guests", "campaigns"),
    ("/api/leagues/{league_id}/guests", "campaigns"),
    ("/api/campaigns/calendar/subscription", "campaigns"),
    ("/api/share-links/all", "sharing"),
    ("/api/share-links/users/", "sharing"),
    ("/api/addons/settings", "addons"),
    ("/api/backups/settings", "backups"),
    ("/api/settings/oidc-button-icon", "settings"),
    ("/api/table/prep-tasks", "preparation"),
    ("/api/files/reveal", "files"),
)


def _desktop_group(path: str):
    for prefix, group in DESKTOP_EXTRA_GROUPS:
        if path.startswith(prefix):
            return group
    return None


def catalog():
    from ..main import app
    for route in endpoint_routes(app.routes):
        if not route.path.startswith("/api/"):
            continue
        group = api_keys.route_permission(route)
        extra = False
        if group and route.include_in_schema and api_keys.route_min_role(route):
            pass
        else:
            group = _desktop_group(route.path)
            if not group:
                continue
            extra = True
        for method in sorted(route.methods & {"GET", "POST", "DELETE", "PUT", "PATCH"}):
            write = (method != "GET") if extra else (api_keys.required_level(route, method) == api_keys.LEVEL_WRITE)
            yield dict(operation=method+" "+route.path, group=group,
                       name=route.summary or route.name,
                       write=write), route


def endpoint(route, method, user):
    # Rebuild just the selected operation with its merged parent guards. No
    # global dependency changes, user-supplied endpoint, URL, cookies or headers.
    local = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    local.dependency_overrides[get_current_user] = lambda: user
    local.add_api_route(route.path, route.endpoint, methods=[method],
                        dependencies=route.dependencies, tags=route.tags, name=route.name,
                        response_class=route.response_class, response_model=route.response_model,
                        response_model_include=route.response_model_include,
                        response_model_exclude=route.response_model_exclude,
                        response_model_by_alias=route.response_model_by_alias,
                        response_model_exclude_unset=route.response_model_exclude_unset,
                        response_model_exclude_defaults=route.response_model_exclude_defaults,
                        response_model_exclude_none=route.response_model_exclude_none,
                        status_code=route.status_code, openapi_extra=route.openapi_extra)
    return local


async def request_local(app, method, path, query, request):
    # httpx buffers ASGI bodies, so enforce the transfer ceiling as chunks arrive.
    exceeded = False
    async def bounded(scope, receive, send):
        sent = 0
        async def transmit(message):
            nonlocal sent, exceeded
            sent += len(message.get("body",b""))
            if sent > LIMIT:
                exceeded = True
                raise HTTPException(413, "文件超过暂存上限。")
            await send(message)
        await app(scope, receive, transmit)
    transport = httpx.ASGITransport(app=bounded, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport,base_url="http://127.0.0.1") as client:
        response = await client.request(method, path, params=query, **request)
    if exceeded:
        raise HTTPException(413, "响应超过 32 MiB，修改操作请先核对结果。")
    return response


async def manage(desk, cmd):
    routes = list(catalog())
    if cmd.action == "list":
        rows = [r for r,_ in routes if (not cmd.group or cmd.group==r["group"]) and
                cmd.search.casefold() in (r["name"]+" "+r["operation"]).casefold()]
        return dict(total=len(rows), groups=sorted({r["group"] for r,_ in routes}),
                    rows=rows[cmd.offset:cmd.offset+40])
    selected = [(item,r) for item,r in routes if item["operation"]==cmd.operation]
    if len(selected)!=1:
        raise HTTPException(404, "请从管理操作列表选择唯一的 operation。")
    item, route = selected[0]
    method = cmd.operation.split()[0]
    local = endpoint(route, method, desk.user)
    if cmd.action == "schema":
        doc = local.openapi()
        return dict(**item, schema=doc["paths"][route.path_format][method.lower()],
                    components=doc.get("components",{}))
    if set(cmd.path)!=set(route.param_convertors) or any(
            v in (".","..") or any(c in v for c in "/\\?#%\0") for v in cmd.path.values()):
        raise HTTPException(422, "请逐项提供有效的路径参数。")
    path = route.path_format.format(**{k:quote(v,safe="") for k,v in cmd.path.items()})
    body = staged_json(desk, cmd.body_file, cmd.body)
    request = {}
    if cmd.files:
        if body is not None and not isinstance(body, dict):
            raise HTTPException(422,"表单字段必须是对象。")
        if any(n not in desk.files for n in cmd.files.values()) or sum(len(desk.files[n]) for n in cmd.files.values())>LIMIT:
            raise HTTPException(422,"请核对暂存文件和上传总量。")
        request.update(files={k:(name,desk.files[name]) for k,name in cmd.files.items()}, data=body or {})
    elif body is not None:
        request["json"] = body
    if item["write"]:
        if not cmd.request:
            raise HTTPException(422, "修改操作需要唯一 request。")
        import hashlib
        files = [*cmd.files.values(), *([cmd.body_file] if cmd.body_file else [])]
        fingerprint = digest([cmd.model_dump(), {n:hashlib.sha256(desk.files[n]).hexdigest() for n in files}])
        if cmd.request in desk.operations:
            old, reply = desk.operations[cmd.request]
            if old != fingerprint:
                raise HTTPException(409,"请求编号已用。")
            return reply
        if len(desk.operations)>=256:
            raise HTTPException(409, "连接回执已满。")
        desk.operations[cmd.request] = fingerprint, dict(error="上次操作未收到回执，请先核对结果。")
    response = await request_local(local, method, path, cmd.query, request)
    if not response.is_success:
        result = dict(status=response.status_code, error="操作失败，请核对参数和权限。")
        if response.status_code<500:
            try:
                detail = response.json().get("detail")
                if isinstance(detail,str):
                    result["error"] = detail[:500]
                elif isinstance(detail,list):
                    result["fields"] = [e.get("loc") for e in detail[:10] if isinstance(e,dict)]
            except (ValueError,AttributeError):
                pass
    elif not response.content:
        result = dict(status=response.status_code)
    elif "json" in response.headers.get("content-type","") and len(response.content)<=256000:
        result = dict(status=response.status_code,result=response.json())
    else:
        result = dict(status=response.status_code, contentType=response.headers.get("content-type"),
                      **store(desk,uuid4().hex+".bin",response.content))
    if item["write"]:
        desk.operations[cmd.request] = fingerprint, result
    return result
