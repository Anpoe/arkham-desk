"""Private turn guidance. Only the seat's existing rules grant actions."""

import re

MAX_ACTIONS = 40


GUIDE = """
先读 workflow。recommended 按当前行动推荐，不要求逐项调用。上下文已有答案时不重复查询。
优先核对 pending、当前检定和已发生的结果。prepAssets.pending 仅供核对未带入的素材，不扩大公开范围。
previousStop 是之前的中断。本轮只看新的 stopped 和 mustStop，已结算的后果不再执行。
工具错误不算完成。mustStop 为真时只核对或收尾并提交本轮，等待下一次玩家回应。
"""

# After requesting a roll even an apparently harmless draw or cue would change the turn.
READS = frozenset("""
    search_rules read_module recall find_props find_scene_plans deployment_status
    world_status world_archive recall_world npc_view calendar_month prep_review
""".split())
WRAP_UP = frozenset("""
    finish_event close_thread record_world plan_event cancel_plan resolve_prep_review
""".split())


def stop(seat):
    if seat.query:
        return "public", "场外问答只提交公开回答"
    if seat.reply.get("check"):
        return "await_roll", "已有检定，等待玩家投掷后再继续"
    if getattr(seat, "world", None) and seat.world.stopped:
        return "interrupted", "已中断，仅可核对与收尾，须按实际时刻提交并等待玩家回应"
    return None


def allowed(name, pause):
    if not pause:
        return True
    phase = pause[0]
    return phase != "public" and (name in READS or phase == "interrupted" and name in WRAP_UP)


def guidance(seat, data):
    """Bound suggestions to real capabilities. Free text affects ranking, never permissions."""
    pause = stop(seat)
    if pause:
        phase, reason = pause
        options = ["world_status", "prep_review", "finish_event", "resolve_prep_review"] if phase == "interrupted" else []
        return dict(phase=phase, mustStop=True, reason=reason, next="finish",
                    recommended=[n for n in options if n in seat.tools])

    text = data.get("input", "").casefold()
    state = seat.encounter.state
    world = seat.world.status()
    pending = []
    selected = []

    def add(*names):
        for name in names:
            if name in seat.tools and name not in selected:
                selected.append(name)

    review = world.get("prepReview") or {}
    if review.get("total"):
        pending.append(dict(kind="prep_review", count=review["total"]))
        add("prep_review", "resolve_prep_review")
    for record in world.get("records", []):
        if record["status"] in ("due", "triggered"):
            pending.append(dict(kind=record["status"], ref=record["ref"]))
            add("finish_event" if record["status"] == "due" else "close_thread")
    for plan in world.get("plans", []):
        if plan["status"] == "blocked":
            pending.append(dict(kind="blocked", ref=plan["ref"]))
            add("world_status", "plan_event", "cancel_plan")

    combat = state.get("combat") or {}
    if data.get("exchangeResult"):
        phase = "exchange_resolved"
        add("advance_combat", "injury_care", "combat_condition")
    elif data.get("propAction"):
        phase = "prop"
        add("find_props", "read_module", "request_check", "give_clue", "present_prop")
    elif combat or data.get("pieceAction") or re.search("交锋|攻击|射击|战斗|拔枪|挥剑|attack|combat", text):
        phase = "combat"
        if not combat:
            add("read_module", "remember_npc", "begin_combat")
        if data.get("deployment") or data.get("pieceAction"):
            add("deployment_status", "piece_aim", "move_piece", "resume_move")
        add("weapon_attack", "combat_exchange", "advance_combat", "injury_care", "combat_condition", "end_combat")
    elif data.get("kind") == "roll":
        phase = "roll_result"
        add("read_module", "record_world")
        if data.get("check", {}).get("passed"):
            add("give_clue", "set_scene", "grant_prop")
        else:
            add("recall_world", "track_thread")
    elif re.search("休息|睡|等到|等待|过夜|赶路|旅行|小时|分钟|明天|次日|日程|跳过|rest|sleep|travel|wait until", text):
        phase = "time"
        add("advance_time", "advance_until", "world_status", "recall_world", "set_scene", "plan_event", "calendar_month")
    elif re.search("问|说|交谈|告诉|对话|打听|劝|聊天|ask|tell|talk|speak", text):
        phase = "dialogue"
        add("npc_view", "recall_world", "read_module", "record_world", "request_check", "recall")
    elif re.search("背包|物品|交给|捡起|买|丢掉|使用|inventory|give|take|buy", text):
        phase = "inventory"
        add("find_props", "transfer_prop", "inventory", "consume_items", "move_loot", "grant_prop")
    else:
        phase = "investigate"
        add("read_module", "recall_world", "request_check", "give_clue", "set_scene", "record_world")
    if data.get("scenePlanCount"):
        add("find_scene_plans", "present_prepared", "show_deployment")
    if data.get("exploration") or re.search("地图|探索|路线|探路|map|explore", text):
        add("explore_map")
    if data.get("team"):
        add("companion_call", "companion_plan", "companion_check")
    if re.search("规则|裁定|rulebook", text):
        add("search_rules", "cite_rule", "record_ruling")
    if re.search("随机表|抽表|掷表|random table", text):
        add("draw_table")
    if not data.get("scene") or data.get("scene") == "序章":
        add("set_scene")
    return dict(phase=phase, mustStop=False, next="review" if pending else "act_or_finish",
                pending=pending[:8], pendingCount=len(pending), recommended=selected)


def limit():
    return dict(phase="limit", mustStop=True, next="finish", reason="已到操作上限，不再尝试结算")


def receipt(seat, action, result, remaining):
    """Never put adapter metadata in game records, rolls or the public reply."""
    pause = stop(seat)
    if not remaining:
        flow = limit()
    elif pause:
        flow = dict(phase=pause[0], mustStop=True, reason=pause[1], next="finish")
    elif "error" in result:
        flow = dict(phase="correct", mustStop=False, next="check_arguments", tool=action)
    else:
        flow = dict(phase="turn", mustStop=False, next="act_or_finish")
    return dict(result, workflow=dict(flow, remaining=remaining))
