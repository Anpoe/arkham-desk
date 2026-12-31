"""One local desktop principal. Reuse the registry and the prep task transaction."""
import asyncio
from copy import copy
from uuid import UUID

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder

from .. import api_keys, config
from .desk_protocol import Workspace


def workspace(user, cmd):
    from ..mcp_server.tools import TOOLS, ToolContext, call_tool, list_tools, personal
    from .campaigns.connection import desktop_binding

    with config.SessionLocal() as db:
        ctx = ToolContext(user, {api_keys.ALL_PERMISSIONS: api_keys.LEVEL_WRITE}, db)
        definitions = list_tools(ctx)
        if cmd.campaign_id:
            key, _, _, _ = desktop_binding(db, user.id, cmd.campaign_id)
            db.info["desktop_campaign"] = (user.id, cmd.campaign_id)
            actor = copy(user)
            actor.api_key_id = key.id
            actor.key_permissions = key.permissions
            scoped = ToolContext(actor, key.permissions, db)
            definitions.extend(list_tools(scoped))
            if isinstance(TOOLS.get(cmd.tool), personal.PersonalTool):
                ctx = scoped
        if cmd.operation == "list":
            return dict(tools=[dict(name=d["name"], title=d["title"], readOnly=d["annotations"]["readOnlyHint"])
                               for d in definitions],
                        campaignTools=[t.name for t in personal.TOOLS])
        spec = next((d for d in definitions if d["name"] == cmd.tool), None)
        if not spec:
            raise HTTPException(422, "工具不可用，个人战役工具请提供 campaign_id。")
        if cmd.operation == "schema":
            return spec
        result = call_tool(cmd.tool, cmd.arguments, ctx)
        if result.get("isError"):
            return dict(error=result["content"][0]["text"])
        return result


async def preparation(user, cmd, *, desk=None):
    from ..routers import table_prep as prep
    from . import prep_flow

    def with_step(result):
        return dict(result, workflow=prep_flow.status(result, desktop=True))

    from . import prep_direct, prep_workspace, prep_fidelity
    from . import prep_visual as visual
    action = cmd.action
    models = dict(create=prep.tasks.Create, resolve=prep.tasks.Resolve, launch=prep.prep_launch.PrepTeam,
                  update=prep.prep_progress.Update,
                  parse=prep_direct.ParseStart, parse_status=prep_direct.ParseStatus, parse_submit=prep_direct.ParseSubmit)
    models.update({k.removeprefix("arkham_prep_"): v[0] for k,v in prep.TOOLS.items()})
    models.update(prep_workspace.MODELS)
    models.update(prep_fidelity.MODELS)
    from . import prep_maps
    models.update(prep_maps.MODELS)
    models.update(visual_sources=prep_workspace.Target,visual_preflight=visual.Source,visual_patch=visual.Work)
    models.update({k:visual.Work for k in visual.ACTIONS})
    if action == "schema":
        schemas = {k:m.model_json_schema() for k,m in models.items()}
        fields = schemas["create"]["properties"]
        fields["structured"].pop("default", None)
        fields["structured"]["description"] = (
            "客户端整理可试跑手册时填 true。桌面端 CoC 和 D&D 任务默认启用，自动任务除外。"
            "两个开关均为 false 时仅收集草稿，不能开团。"
        )
        fields["unified"]["description"]="首次完整备团设 true。先 locate 确认版本和 minimum_requests。false 走旧手册协议。"
        fields["rebuild"]["description"]="仅用户明确要求整书重备时设 true。已有成果微调用 propose。"
        fields["automatic"]["description"] = "仅在获准调用所选模型服务时启用。与 structured 互斥。"
        fields["allow_media"]["description"] = "获授权后复用公开素材及符合条件的影音、面板方案。"
        fields["text_only"]["description"]="仅在明确只做文字时启用。默认自动匹配当前文档、当前服务唯一有效的一次性页像授权。"
        fields["visual_id"]["description"]="使用本次 visual_preflight 回执 session_authorized 或 visual_sources 授权的来源编号。visual_service 与授权服务一致，另填 visual_limit、visual_pixels。visual_only=true 仅整理图片。"
        for k,desc in (visual.ACTIONS|prep_maps.ACTIONS).items():
            schemas[k]["description"]=desc
        fields["allow_map"]["description"] = "获授权后复用探索地图及符合条件的部署方案。"
        fields["original_only"]["description"] = "仅按原文备团，不合并人工条目和已备场景方案。"
        return schemas
    if action == "visual_provider":
        from ..routers import prep_worker
        info, _ = await asyncio.to_thread(prep_worker.provider, "vision")
        return info
    if action == "provider":
        return await asyncio.to_thread(prep.service, user)
    if action == "list":
        return [with_step(task) for task in await asyncio.to_thread(prep.list_tasks, user)]
    body = models[action].model_validate(cmd.arguments) if action in models else None
    if action in prep_fidelity.MODELS:
        if action=="review_assets" and (desk is None or not desk.prep_images or body.visual_id not in desk.preflight_ids):
            raise HTTPException(403, "请在本次授权连接中先执行 visual_preflight。")
        return await asyncio.to_thread(prep_fidelity.dispatch,user,body)
    if action=="import_source" and body.book_id:
        raise HTTPException(422,"原书必须用 import_book 加 review_pages，禁止以改写文本代替原书。")
    if action == "parse":
        result = await asyncio.to_thread(prep_direct.start, user, body, launch_worker=False)
        if body.mode == "app" and result.get("state") == "active":
            prep_direct.spawn(user, result["task_id"])
        return result
    if action == "parse_status":
        return await asyncio.to_thread(prep_direct.status, user, body)
    if action == "parse_submit":
        return await asyncio.to_thread(prep_direct.submit, user, body)
    if action=="visual_sources":
        return await asyncio.to_thread(visual.granted,user,body)
    if action=="visual_preflight":
        info = await asyncio.to_thread(visual.book_source,user,body)
        if desk is not None and desk.prep_images and body.book_id:
            desk.preflight_ids.add(info["source_id"])
            info.update(session_authorized=True, visual_id=info["source_id"],
                        instructions="本次连接已授权本书所选页。创建任务时填 visual_id、visual_service（同 service）、visual_limit 和 visual_pixels。仅限本连接外部整理，不调用后台模型。")
        return info
    if action=="visual_patch":
        return await asyncio.to_thread(visual.edit,user,cmd.task_id,"propose",body)
    if action in prep_workspace.MODELS:
        return await asyncio.to_thread(prep_workspace.dispatch, user, action, body, cmd.task_id)
    if action == "create":
        source_id = body.visual_id
        permitted = bool(desk is not None and desk.prep_images and source_id
                         and source_id in desk.preflight_ids and not body.automatic)
        result = await prep.create_task(body, user, desktop=True, paired_images=permitted)
        if permitted:
            desk.preflight_ids.discard(source_id)
        return with_step(result)
    try:
        key = UUID(cmd.task_id or "")
    except ValueError:
        raise HTTPException(422, "请提供有效任务编号。")
    if action == "inspect":
        return with_step(await asyncio.to_thread(prep.inspect, key, user))
    if action in ("launch", "update"):
        result = await asyncio.to_thread(getattr(prep, action), key, body, user)
        if action == "launch":
            result["workflow"] = prep_flow.preview(str(key), body, result)
        else:
            result["workflow"] = prep_flow.update(str(key), body, result)
        return result
    if action in prep_maps.ACTIONS:
        return await asyncio.to_thread(prep_maps.run,user,str(key),action,body)
    if action in visual.ACTIONS:
        if action=="visual_status":
            return await asyncio.to_thread(visual.edit,user,str(key),"status",body)
        grant=prep.Grant(user,str(key),"desktop-"+str(key),"",0)
        return await asyncio.to_thread(prep.run,grant,body,desktop=True,visual_action=action)
    if "arkham_prep_"+action in prep.TOOLS:
        grant = prep.Grant(user, str(key), "desktop-"+str(key), "", 0)
        return await asyncio.to_thread(prep.run, grant, body, desktop=True)
    return with_step(await prep.control(key, action, body, user))


async def dispatch(user, cmd, *, desk=None):
    if user.role != "admin" or not user.session_id or user.api_key_id:
        raise HTTPException(403, "需要本机管理员会话。")
    if isinstance(cmd, Workspace):
        return jsonable_encoder(await asyncio.to_thread(workspace, user, cmd))
    try:
        return jsonable_encoder(await preparation(user, cmd, desk=desk))
    except HTTPException as exc:
        from . import prep_flow

        return dict(error=exc.detail, workflow=prep_flow.recovery(
            cmd.task_id, True, cmd.action, exc.status_code, cmd.arguments.get("request_id")
        ))
