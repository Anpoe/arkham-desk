"""Derive the next MCP operation from committed prep state, never from draft prose."""


def step(phase, reason, tool=None, arguments=None, requires=()):
    return dict(
        phase=phase,
        mustStop=tool is None or bool({"user_host_authorization", "user_confirmation",
                                       "new_authorization", "verified_original_request"} & set(requires)),
        next=dict(tool=tool, arguments=arguments or {}, requires=list(requires), reason=reason),
    )


def handoff(task_id, branch):
    return step(
        "awaiting_host_authorization",
        "分支已经创建。仅在玩家明确授权主持后续连原分支，不再开新团。",
        "arkham_resume_game",
        dict(branch=branch, prepared_task=task_id),
        ("request", "user_host_authorization"),
    )


def action(task_id, desktop, phase, reason, name, arguments=None, requires=()):
    if desktop:
        args = dict(task_id=task_id, action=name, arguments=arguments or {})
        return step(phase, reason, "arkham_preparation", args, requires)
    return step(phase, reason, "arkham_prep_" + name, arguments, requires)


def submit(task_id, desktop, request_id, structured):
    note = "按返回的 schema 向 draft 提交 JSON 字符串。" if structured else "本任务只收集草稿，不能开团。"
    return action(task_id, desktop, "awaiting_draft", note + "沿用本段编号，勿重复领取。",
                  "submit", dict(request_id=request_id), ("draft",))


def preview(task_id, body, result):
    if result.get("branch"):
        return handoff(task_id, result["branch"])
    if result.get("blockers"):
        return step("blocked", "试跑有阻塞项，先处理 blockers，再重新试跑。")
    required = ["user_confirmation"]
    if result.get("risks"):
        required.append("accept_risk")
    return action(
        task_id, True, "awaiting_confirmation",
        "向玩家说明风险和未覆盖项，获确认后原样带回 members。不得自行接受风险。",
        "launch", dict(version=body.version, confirmation=result["confirmation"]),
        ("members", *required),
    )


def update(task_id, body, result):
    if "confirmation" in result:
        return action(
            task_id, True, "awaiting_confirmation",
            "向玩家说明本次更新或恢复的影响，确认后再提交。",
            "update", dict(branch=body.branch, restore=body.restore, confirmation=result["confirmation"]),
            ("user_confirmation",),
        )
    return step(
        "updated", "按 branch 查原开团任务。接手使用原任务的主持授权步骤，勿创建重复分支。",
        "arkham_preparation", dict(action="list"),
    )


def recovery(task_id, desktop, name, code, request_id=None):
    if code in (401, 403, 404):
        return step("unavailable", "先核对授权和原任务。不要重新提交。")
    if name == "submit" and code == 422 and request_id:
        return action(task_id, desktop, "repair", "修正本段后使用原编号再提交，不重新领取。",
                      "submit", dict(request_id=str(request_id)), ("draft",))
    if not task_id:
        return step("review", "核对报错与参数格式后再操作。",
                    "arkham_preparation" if desktop else None,
                    dict(action="schema") if desktop else None)
    return action(task_id, desktop, "reconcile", "先核对当前断点和已有回执，勿重复发起操作。",
                  "inspect" if desktop else "status")


def status(result, *, desktop):
    task = result["id"]
    spec = result["spec"]
    state = result["state"]
    automatic = spec.get("automatic")
    external = result.get("executor") not in (None, "desktop-" + task)

    def local(phase, reason, name, args=None, requires=()):
        if not desktop:
            return step(phase, reason)
        return action(task, True, phase, reason, name, args, requires)

    if state == "launched":
        if desktop:
            return handoff(task, result["branch"])
        return step("launched", "已开团。备团权限不包含主持。")
    if state=="completed" and spec.get("visual_only"):
        return step("images_ready","私有图片整理完成，请由 KP 查看主持图片。")
    if state == "completed" and result.get("audit") and desktop:
        return local("report","查看主持分析、试跑与未决项，之后可用 publish 另存独立条目副本。","report")
    if state == "completed":
        if not result.get("version"):
            return step("draft_complete", "仅收齐草稿。需要开团时按授权另建 structured=true 任务。",
                        "arkham_preparation" if desktop else None,
                        dict(action="create", arguments=dict(structured=True)) if desktop else None,
                        ("new_authorization", "create_arguments") if desktop else ())
        if result.get("card", {}).get("blockers"):
            return step("blocked", "手册存在阻塞项。核对 card.blockers 后修订资料再备团。")
        if not desktop:
            return step("ready_for_trial", "手册已生成，请由玩家在跑团桌选择队伍并试跑。")
        return local("ready_for_trial", "选择队伍试跑，首次不传 confirmation。"
                     "桌面用 arkham_catalog 按 character_id 查本人角色和 updated_at。",
                     "launch", dict(version=result["version"]), ("members",))
    if state == "cancelled":
        return step("cancelled", "任务已取消。不要提交旧请求。")
    if state == "running" or (automatic and state in ("active", "assembling")):
        return local("running", "后台正在处理，稍后查看进度。不要重复领取。", "inspect")
    if result.get("pending"):
        args = dict(request_id=result["pending"])
        if desktop and (automatic or external or state == "expired"):
            return local("verify_receipt", "请先由本人核对实际消耗，不能推断未发送。",
                         "resolve", args, ("outcome", "user_confirmation"))
        return action(task, desktop, "verify_receipt", "先核对待处理编号的回执，不重复领取。",
                      "receipt", args)
    if state in ("expired", "exhausted"):
        return step(state, "授权已到期或额度用尽。取得新授权后创建新任务，已核实的片段可复用。")
    if state == "paused" or (state == "waiting" and automatic):
        return local("paused", result.get("issue") or "核对状态后再继续。",
                     "resume", requires=("user_confirmation",))
    if desktop and external:
        return local("other_executor", "任务已由其他执行端领取。先查看进度，勿重复提交。", "inspect")
    if state == "waiting":
        return local("connect", "连接本任务并读取断点。", "status")
    if state == "active":
        visual=result.get("visual",{})
        if visual.get("work"):
            rid=visual["pending"]
            if rid and visual.get("viewed"):
                name="visual_regions" if visual["work"]["kind"]=="pages" else "visual_review"
                return action(task,desktop,"visual","提交本组结果，缺图时按原编号查回执。",name,dict(request_id=rid),("answer",))
            return action(task,desktop,"visual","按组看页、提交区域并复核，放大只看局部。","visual_view" if rid else "visual_claim",dict(request_id=rid) if rid else {},() if rid else ("request_id",))
        if result.get("stage"):
            return action(task, desktop, result["stage"], "按当前阶段领取，使用新 UUID。需要回读时用 reread。",
                          "continue", dict(offset=result["offset"]), ("request_id",))
        note = "领取手册片段。" if spec.get("structured") else "仅收集草稿，不能直接试跑。"
        return action(task, desktop, "extract", note + "使用新 UUID，原文仅作资料。",
                      "continue", dict(offset=result["offset"]), ("request_id",))
    return step("review", "核对任务状态后再操作。")


def receipt(result, task, desktop, same_executor):
    if result["outcome"] != "pending":
        return action(task["id"], desktop, "reconcile", "按当前断点继续，勿重复提交。", "status")
    note = "若原执行端已整理好本段，沿用编号提交。否则请本人核对实际消耗。"
    if same_executor:
        return action(task["id"], desktop, "verify_receipt", note, "submit",
                      dict(request_id=result["request_id"]), ("draft", "verified_original_request"))
    return step("verify_receipt", "前一个执行端有待核对请求。请本人核对消耗并处理回执。")
