"""Private board copied from preparation, with a separate public turn projection."""

import hashlib
import json
from . import battle_actions, battle_grid, prop_actions, host_media


def stamp(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()[:20]


def archive(state, board):
    memory = state.setdefault("boardMemory", {})
    memory[stamp([board["scene"], board["plan"]])] = {
        k: v for k, v in board.items() if k in ("slots", "map", "battle", "layout")
    }
    while len(memory) > 24:
        del memory[next(iter(memory))]


def numbering(board):
    n = max((u.get("number", 0) for u in board["slots"]), default=0)
    for u in board["slots"]:
        if not u.get("hidden") and not u.get("number"):
            n += 1
            u["number"] = n


def specs(tool):
    slot = dict(type="integer", minimum=1)
    percent = dict(type="number", minimum=0, maximum=100)
    return [
        tool("resume_move", "已完成反应裁定，仍可移动时继续刚才的路线。", slot=slot),
        tool(
            "piece_aim",
            "按棋子编号检查射程、视线与掩体。",
            slot=slot,
            target=slot,
            kind=dict(type="string", enum=["melee", "ranged", "spell"]),
        ),
        tool("deployment_status", "查看本存档站位、棋子编号与战斗绑定，结果仅主持可见。"),
        tool(
            "bind_piece",
            "按本次战斗参战编号绑定棋子。玩家 pc，队友 combatRef，敌人用已登记的 NPC 编号。",
            slot=slot,
            actor={"type": "string"},
        ),
        tool(
            "move_piece",
            "按已确认行动移动棋子，x、y 为底图百分比。战斗中只移动当前行动者，先完成距离和障碍裁定。",
            slot=slot,
            x=percent,
            y=percent,
        ),
        tool(
            "piece_visibility",
            "确已发现或脱离视野时改变棋子可见性。",
            slot=slot,
            hidden={"type": "boolean"},
        ),
    ]


def active(seat):
    state = seat.encounter.state
    board = state.get("deployment")
    if not board:
        return None
    combat = state.get("combat") or {}
    plan = prop_actions.prepared(seat.module_data).get(board["plan"])
    if (
        board["scene"] != seat.reply.get("scene", seat.scene)
        or not plan
        or ("layout" in board and board["layout"] != stamp(plan))
        or seat.reply.get("media", {}).get("image", board["map"]) != board["map"]
        or not (
            prop_actions.authorized_map(seat.module_data, plan, "map:" + board["map"])
            or any(
                a.get("kind") == "map" and a.get("id") == board["map"] for a in seat.media.values()
            )
        )
        or (board["battle"] is not None and combat.get("id") != board["battle"])
    ):
        archive(state, board)
        state.pop("deployment", None)
        seat.encounter.changed = True
        return None
    if "layout" not in board:
        board["layout"] = stamp(plan)
        seat.encounter.changed = True
    if pending := board.get("pendingMovement"):
        if pending["key"][1:3] != [combat.get("id"), combat.get("round")] or pending["key"][
            4
        ] != combat.get("current"):
            board.pop("pendingMovement")
            seat.encounter.changed = True
    numbering(board)
    return board


def attach(seat, plan):
    state = seat.encounter.state
    combat = state.get("combat") or {}
    prior = active(seat)
    if prior and prior["plan"] == plan:
        return status(seat, prior)
    previous_media = dict(seat.reply.get("media", {}))
    result = prop_actions.show_deployment(seat.module_data, seat.media, seat.reply, plan, combat)
    if "error" in result:
        return result
    p = prop_actions.prepared(seat.module_data)[plan]
    slots = []
    try:
        grid = battle_grid.grid(p, seat.reply["media"]["image"])
    except ValueError:
        seat.reply["media"] = previous_media
        return {"error": "网格无效，请重新校准部署。"}
    if prior:
        archive(state, prior)
    names = {e["id"]: e.get("name") for e in seat.module_data.get("entries", []) if e.get("id")}
    team = getattr(seat, "team", None)
    actors = (
        {
            battle.hero: team.members[ref].get("name")
            for ref, battle in team.battles.items()
            if battle.hero in seat.encounter.allies
        }
        if team
        else {}
    )
    for i, u in enumerate(p.get("units") or []):
        actor = None
        if u["side"] == "玩家" and not any(s["actor"] == "pc" for s in slots):
            actor = "pc"
        elif u["side"] == "队友" and actors:
            matches = [r for r, n in actors.items() if n and n == names.get(u.get("entry"))]
            if len(matches) == 1:
                actor = matches[0]
                del actors[actor]
        slots.append(dict(u, slot=i + 1, actor=actor))
    board = dict(
        plan=plan,
        map=seat.reply["media"]["image"],
        scene=seat.reply.get("scene", seat.scene),
        battle=combat.get("id"),
        slots=slots,
    )
    board["layout"] = stamp(p)
    old = state.get("boardMemory", {}).get(stamp([board["scene"], plan]))
    if old and old.get("layout") == board["layout"] and old["map"] == board["map"]:
        for saved, current in zip(old["slots"], slots):
            for k in ("x", "y", "hidden", "number"):
                if k in saved:
                    current[k] = saved[k]
            if saved["actor"] in seat.encounter.allies or (
                old["battle"] == board["battle"] and saved["actor"] in combat.get("order", [])
            ):
                current["actor"] = saved["actor"]
        for s in slots:
            if s["actor"] and sum(t["actor"] == s["actor"] for t in slots) > 1:
                s["actor"] = None
    if grid:
        board["grid"] = grid
    numbering(board)
    state["deployment"] = board
    seat.encounter.changed = True
    return status(seat, board)


def status(seat, board):
    result = dict(
        queued=True,
        **{k: v for k, v in board.items() if k != "grid"},
        combat=seat.encounter.state.get("combat"),
    )
    if board.get("grid"):
        result["grid"] = {k: board["grid"][k] for k in ("mode", "unit", "scale", "w", "h")}
        result["mobility"] = {
            u["slot"]: battle_grid.mobility(seat, board, u) for u in board["slots"] if u["actor"]
        }
    return result


def act(seat, name, args):
    if name == "show_deployment":
        return attach(seat, args["plan"])
    b = active(seat)
    if not b:
        return {"error": "请先用 show_deployment 打开当前场景的布阵。"}
    if name == "deployment_status":
        return status(seat, b)
    n = args["slot"]
    if type(n) is not int or not 1 <= n <= len(b["slots"]):
        return {"error": "无效棋子编号。"}
    unit = b["slots"][n - 1]
    combat = seat.encounter.state.get("combat") or {}
    if name == "bind_piece":
        actor = args["actor"]
        if not isinstance(actor, str) or actor not in combat.get("order", []):
            return {"error": "角色未参战。"}
        if (actor == "pc") != (unit["side"] == "玩家") or (actor in seat.encounter.allies) != (
            unit["side"] == "队友"
        ):
            return {"error": "请核对阵营。"}
        if any(u["actor"] == actor and u is not unit for u in b["slots"]):
            return {"error": "已绑定其他棋子。"}
        unit["actor"] = actor
        b["battle"] = combat["id"]
    elif name == "piece_aim":
        t = args.get("target")
        if (
            not b.get("grid")
            or type(t) is not int
            or not 1 <= t <= len(b["slots"])
            or args.get("kind") not in ("melee", "ranged", "spell")
        ):
            return {"error": "请核对校准、目标和行动类型。"}
        return battle_actions.aim(b, unit, b["slots"][t - 1], args["kind"])
    elif name in ("move_piece", "resume_move"):
        if combat and (unit["actor"] != combat["current"] or inactive(seat, unit["actor"])):
            return {"error": "请核对战斗绑定与当前先攻。"}
        if combat and unit["actor"] == "pc" and seat.encounter.advanced_player:
            return {"error": "请等待玩家下一轮行动。"}
        if (
            combat
            and unit["actor"] == "pc"
            and seat.team
            and (seat.team.turn.get("speakingAs") or not seat.team.player_turn)
        ):
            return {"error": "等待玩家决定。"}
        if unit["actor"] == "pc" and name == "move_piece" and getattr(seat, "piece_intent", None):
            return {"error": "本次已有玩家操作，不能重复移动。"}
        return battle_actions.try_move(seat, b, unit, args, name == "resume_move")
    elif name == "piece_visibility" and type(args["hidden"]) is bool:
        unit["hidden"] = args["hidden"]
    else:
        return {"error": "请核对操作。"}
    seat.encounter.changed = True
    return dict(slot=n, updated=True)


def inactive(seat, actor):
    state = seat.encounter.state
    health = seat.encounter.stats if actor == "pc" else seat.encounter.allies.get(actor, {})
    return bool(
        health.get("HP") == 0
        or actor in state.get("combat", {}).get("retired", [])
        or state.get("injuries", {}).get(actor, {}).get("down")
        or seat.encounter.npcs.get(actor, {}).get("hp") == 0
    )


def project(seat):
    board = active(seat)
    if not board:
        return None
    combat = seat.encounter.state.get("combat") or {}
    assets = [*(seat.module_data.get("resources") or []), *(seat.module_data.get("assets") or [])]
    tokens = {
        "token:" + t["id"]: t["id"]
        for t in assets
        if t.get("kind") == "token" and host_media.valid_id(t.get("id"))
    }
    units = []
    for u in board["slots"]:
        if u.get("hidden"):
            continue
        actor = u["actor"]
        row = dict(
            x=u["x"],
            y=u["y"],
            side=u["side"],
            token=tokens.get(u.get("token")),
            active=bool(actor and actor == combat.get("current")),
            number=u["number"],
            mine=actor == "pc",
            down=bool(actor and inactive(seat, actor)),
        )
        injury = seat.encounter.state.get("injuries", {}).get(actor, {})
        if injury.get("down") == "死亡":
            row["dead"] = True
        flags = combat.get("conditions", {}).get(actor, {})
        if "隐形" in flags:
            row["invisible"] = True
        if (
            board.get("grid")
            and u["side"] == "敌方"
            and actor in combat.get("order", [])
            and actor not in combat.get("reactions", [])
        ):
            row["threat"] = u.get("reach") or board["grid"]["scale"]
        if actor == "pc":
            row["conditions"] = list(combat.get("conditions", {}).get(actor, {}))
        units.append(row)
    pc = next((u for u in board["slots"] if u["actor"] == "pc" and not u.get("hidden")), None)
    result = dict(
        image=board["map"],
        scene=board["scene"],
        units=units,
        round=combat.get("round", 0),
        canAct=bool(pc and not inactive(seat, "pc") and (not combat or combat["current"] == "pc")),
    )
    if board.get("grid"):
        result["grid"] = board["grid"]
        if pc:
            result.update(battle_grid.mobility(seat, board, pc))
    result["acted"] = bool(combat.get("resolved") and combat.get("current") == "pc")
    result["revision"] = stamp([result, combat.get("id"), board["plan"]])
    numbers = {u["slot"]: u["number"] for u in board["slots"] if not u.get("hidden")}
    for (plan, slot), path in getattr(seat, "trails", {}).items():
        if plan == board["plan"] and slot in numbers:
            result.setdefault("paths", {})[numbers[slot]] = path
    shot = getattr(seat, "shot", None)
    if shot and all(n in numbers for n in shot):
        result["shot"] = [numbers[n] for n in shot]
    hp = seat.reply.get("resources", {}).get("HP")
    if hp and pc:
        result.setdefault("changes", {})[pc["number"]] = hp["after"] - hp["before"]
    for effect in getattr(seat.encounter, "effects", []):
        if effect.get("action") == "exchange" and effect.get("damage"):
            for u in board["slots"]:
                if (
                    u["actor"] == effect.get("target")
                    and u["actor"] != "pc"
                    and not u.get("hidden")
                ):
                    result.setdefault("changes", {})[u["number"]] = -effect["damage"]
    for u in board["slots"]:
        actor = u["actor"]
        before = getattr(seat, "initial_hp", {}).get(actor)
        after = seat.encounter.allies.get(actor, {}).get(
            "HP", seat.encounter.npcs.get(actor, {}).get("hp")
        )
        if u["slot"] in numbers and before is not None and after is not None and before != after:
            result.setdefault("changes", {})[u["number"]] = after - before
    result["event"] = seat.reply.get("event")
    return result
