"""Validate a board intent against the current private encounter, never client geometry."""

from math import isfinite
from fastapi import HTTPException
from .battle_grid import Field, mobility


def valid_point(args):
    return all(
        type(args.get(k)) in (int, float) and isfinite(args[k]) and 0 <= args[k] <= 100
        for k in ("x", "y")
    )


def move(seat, b, u, args, confirmed=False):
    combat = seat.encounter.state.get("combat") or {}
    actor = u["actor"]
    if not valid_point(args):
        return {"error": "坐标须为 0 至 100 的百分比。"}
    path = [dict(x=args["x"], y=args["y"])]
    cost = 0
    if g := b.get("grid"):
        field = Field(g)
        others = [v for v in b["slots"] if v is not u and not v.get("hidden")]
        route = field.route(u, args, {field.cell(v) for v in others})
        limits = mobility(seat, b, u)
        if g["mode"] == "strict":
            if not route:
                return {"error": "目标已占用、原地或无路可达。"}
            if combat and route["cost"] > limits["remaining"] + 1e-7:
                return {"error": "剩余移动力不足。"}
        if route:
            cost, path = route["cost"], route["path"]
        review = not route or bool(combat and cost > limits["remaining"] + 1e-7)
        if combat and actor:
            threats = []
            for v in others:
                if (
                    not v.get("actor")
                    or v["actor"] not in combat["order"]
                    or (u["side"] == "敌方") == (v["side"] == "敌方")
                    or v["side"] == "中立"
                ):
                    continue
                from .host_deployment import inactive

                if inactive(seat, v["actor"]) or v["actor"] in combat.get("reactions", []):
                    continue
                reach = v.get("reach") or g["scale"]
                for start, end in zip([u, *path], path):
                    if (
                        field.distance(v, start) <= reach < field.distance(v, end)
                        and field.aim(v, start)["sight"]
                    ):
                        threats.append(v["slot"])
                        break
            if not confirmed and (
                review or (threats and "撤离" not in combat.get("conditions", {}).get(actor, {}))
            ):
                return dict(
                    reaction=threats,
                    cost=cost,
                    destination=path[-1],
                    notice=(
                        "路径或移动力超出辅助建议，请主持裁定并检查反应，允许时用 resume_move。"
                        if review
                        else "先裁定脱离威胁的反应，仍可移动时用 resume_move 确认原目标。"
                    ),
                )
            combat.setdefault("travel", {})[actor] = dict(
                round=combat["round"], used=limits["used"] + cost
            )
    u.update(path[-1])
    seat.encounter.changed = True
    seat.trails = getattr(seat, "trails", {})
    seat.trails.setdefault((b["plan"], u["slot"]), []).extend(path)
    return dict(slot=u["slot"], updated=True, cost=cost, destination=path[-1])


def try_move(seat, b, unit, args, resume=False):
    combat = seat.encounter.state.get("combat", {})
    key = (
        b["plan"],
        combat.get("id"),
        combat.get("round"),
        unit["slot"],
        unit["actor"],
        unit["x"],
        unit["y"],
    )
    pending = b.get("pendingMovement")
    if resume:
        if not pending or pending["key"] != list(key):
            return {"error": "没有待处理的移动。"}
        args = pending["args"]
    result = move(seat, b, unit, args, resume)
    if "reaction" in result:
        b["pendingMovement"] = dict(key=list(key), args=args, threats=result["reaction"])
        seat.encounter.changed = True
    elif result.get("updated"):
        b.pop("pendingMovement", None)
    return result


def aim(b, source, target, kind):
    field = Field(b["grid"])
    result = field.aim(source, target)
    limit = source.get({"melee": "reach", "ranged": "range", "spell": "spell"}[kind])
    if kind == "melee" and not limit:
        limit = b["grid"]["scale"]
    result.update(limit=limit, inRange=limit is None or result["distance"] <= limit + 1e-7)
    if b["grid"]["mode"] == "strict" and (not result["sight"] or not result["inRange"]):
        result["error"] = "视线被阻挡或超出射程。"
    return result


def weapon(seat, hero, enemy, attack):
    from .host_deployment import active

    b = active(seat)
    if not b:
        return
    combat = seat.encounter.state.get("combat", {})
    actor = combat.get("current")
    other = enemy if actor == hero else hero
    by_actor = {u["actor"]: u for u in b["slots"] if u["actor"]}
    if actor not in by_actor or other not in by_actor:
        if b.get("grid", {}).get("mode") == "strict":
            return {"error": "请先绑定交锋双方的棋子。"}
        return
    start, target = by_actor[actor], by_actor[other]
    if target.get("hidden") and actor == hero:
        return {"error": "目标不可见。"}
    intent = getattr(seat, "piece_intent", None) if actor == "pc" else None
    if (
        intent
        and intent["kind"] in ("melee", "ranged")
        and intent["target"] != target.get("number")
    ):
        return {"error": "目标与玩家选择不符。"}
    attack["shot"] = [start["slot"], target["slot"]]
    if not b.get("grid"):
        return
    kind = (
        intent["kind"]
        if intent and intent["kind"] in ("melee", "ranged")
        else ("ranged" if start.get("range") else "melee")
    )
    result = aim(b, start, target, kind)
    if "error" in result:
        return result
    attack["cover"] = (
        2 if result["cover"] and seat.system == "dnd" and b["grid"]["mode"] == "strict" else 0
    )
    return None


def submit(seat, game, turn, data):
    from .host_deployment import active, project, act

    a = turn.get("pieceAction")
    if a is None:
        return
    bad = HTTPException(409, "站位、行动者或目标已变化，请取消旧行动并重新选择。")
    b = active(seat)
    if (
        not b
        or not isinstance(a, dict)
        or a.get("branch") != game["id"]
        or turn.get("hostKind") != "action"
        or game.get("hostCheck")
        or turn.get("propAction")
        or not valid_point(a)
    ):
        raise bad
    view = project(seat)
    if not view["canAct"] or a.get("revision") != view["revision"]:
        raise bad
    pc = next(u for u in b["slots"] if u["actor"] == "pc")
    kind = a.get("kind")
    if kind not in ("move", "melee", "ranged", "spell", "other"):
        raise bad
    result = dict(kind=kind, x=a["x"], y=a["y"])
    target = next(
        (u for u in b["slots"] if not u.get("hidden") and u.get("number") == a.get("target")), None
    )
    if a.get("target") is not None and (type(a["target"]) is not int or not target):
        raise bad
    if kind in ("melee", "ranged", "spell") and seat.encounter.state.get("combat", {}).get(
        "resolved"
    ):
        raise HTTPException(409, "本回合攻击已经结算。")
    if kind == "move":
        outcome = act(seat, "move_piece", dict(slot=pc["slot"], x=a["x"], y=a["y"]))
        if "error" in outcome:
            raise HTTPException(409, outcome["error"])
        result.update(outcome)
    else:
        if kind in ("melee", "ranged") and (not target or target is pc):
            raise bad
        if target:
            result.update(target=target["slot"], x=target["x"], y=target["y"])
        if b.get("grid") and kind != "other":
            result.update(aim(b, pc, result, kind))
            if "error" in result:
                raise HTTPException(409, result["error"])
            if kind == "spell":
                size, shape = a.get("size"), a.get("shape")
                if (
                    shape not in ("line", "cone", "circle")
                    or type(size) not in (float, int)
                    or not 0 < size <= 10000
                ):
                    raise bad
                result.update(
                    shape=shape,
                    size=size,
                    affected=Field(b["grid"]).area(pc, result, shape, size, b["slots"]),
                )
    seat.piece_intent = a
    data["pieceAction"] = result
