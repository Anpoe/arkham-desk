"""Bind prop actions to a saved turn. Secrets live only in the keeper checkpoint."""

from __future__ import annotations
from collections.abc import Callable
from typing import TYPE_CHECKING
import json
import re

from fastapi import HTTPException

from .keeper import error, label, Encounter

if TYPE_CHECKING:
    from .host_props import Props

KINDS = (
    "item",
    "watch",
    "watch_open",
    "document",
    "lock",
    "radio",
    "terminal",
    "html",
    "shop",
    "dialogue",
    "board",
)
MODES = ("message", "dialog", "panel", "full", "pinned")
GUIDE = """
需要交互时先 grant_prop 再 present_prop，使用返回的 id。同名必须核对编号。panel 只能包含已公开内容。
propAction 是当前道具行动，检定使用原 request_check，等待真实 roll；成功后才用 present_prop 更新公开结果、
用 give_clue 登记新线索。怀表开盖成功要用 watch_open，关盖用 watch，上弦、修复等在 text 中记录状态。失败不可揭露。普通文字行动也按同样规则处理。
lock 只把答案送入 secret，猜测只按程序返回 matched 结算。radio 的 channels 每行形如 98.5|公开节目，
只能给当前位置可听的内容。收听时核对场景和电池，程序已自动扣除一节电池，不要再次扣除。document、terminal 用空行分页。
shop 的 text 每行固定为 商品名|单价|库存|货币名，商品与货币为普通背包物品。玩家确认买入一件后程序扣款、交货、更新库存，禁止再次结算。html 支持静态排版、基础 SVG 和内联颜色/字号，
script 为纯 JS 函数体，入参 event={type,x,y,fromX,fromY,value},state={value}，返回 {value:整数,lines:[[x,y,x,y]],text:字符串}，
画布 320x180，组件只提交玩家确认的文字行动。严禁放秘密、外链、答案或未来状态。仅在原生组件不足时使用。
"""


def specs(tool: Callable) -> list[dict]:
    word = {"type": "string"}
    return [
        tool("find_scene_plans", "主持私用。按名称、条目、触发条件或编号查备团资源，每次八项。", query=word, offset={"type":"integer","minimum":0}),
        tool("show_deployment", "实际进入探索或战斗时，展示已公开的地图及非隐藏棋子。plan 为方案编号，收起用 media_cue hide。", plan=word),
        tool("present_prepared", "按方案编号发布已获道具的公开面板。id 为道具编号。仅首次设锁填 secret，其余填空串。",
             plan=word, id=word, secret=word),
        tool(
            "scene_effect",
            "播放可跳过的氛围效果。label 为公开标题，seconds 为 1 至 60 秒。"
            "同步音频用 media_cue，完整剧情写进旁白。倒计时不改变规则。",
            kind=dict(type="string", enum=["light", "call", "vision", "countdown"]),
            label=word,
            seconds={"type": "integer"},
        ),
        tool(
            "present_prop",
            "发布或替换道具的公开面板。text 必填，提供纯文字替代。image 为当前公开图片编号，"
            "空串沿用原图。secret 仅首次设锁时填。其他不适用字段填空串。关闭或离场后仍可从背包打开。",
            id=word,
            kind=dict(type="string", enum=list(KINDS)),
            text=word,
            image=word,
            mode=dict(type="string", enum=list(MODES)),
            secret=word,
            channels=word,
            html=word,
            script=word,
        ),
    ]


def prepared(module):
    return {p["id"]: p for p in (module or {}).get("scenePlans") or []
            if isinstance(p, dict) and p.get("ready") is True and p.get("id") and p.get("trigger")}


def find_plans(module, media, query, offset):
    plans = prepared(module)
    entries = {e.get("id"): e.get("name") for e in module.get("entries", [])}
    found = []
    for key, p in plans.items():
        row = {k: p.get(k) for k in ("id", "name", "kind", "trigger", "stop", "notes", "mapVersion")}
        row.update(entries=[entries.get(i) for i in p.get("entries", [])],
                   related=[i for i in p.get("related", []) if i in plans],
                   publicMedia=[ref for ref, a in media.items() if a["kind"]+":"+a["id"] in p.get("media", [])],
                   units=[dict(u, name=entries.get(u.get("entry"))) for u in p.get("units") or []])
        if p.get("panel"):
            row.update(panel=p["panel"]["kind"], text=p["panel"]["text"])
        if query.casefold() in json.dumps(row, ensure_ascii=False).casefold():
            found.append(row)
    return dict(total=len(found), plans=found[offset:offset+8])


def authorized_map(module, p, key):
    from .host_media import valid_id
    if not key or key != p.get("publicMap") or not key.startswith("map:"):
        return None
    return next((a for a in [*(module.get("assets") or []), *(module.get("resources") or [])]
                 if a.get("kind")=="map" and valid_id(a.get("id")) and key=="map:"+a["id"]), None)


def show_deployment(module, media, reply, plan, combat):
    from .host_media import cue, valid_id
    p = prepared(module).get(plan, {})
    if p.get("kind") not in ("battle", "explore") or (p["kind"] == "battle" and not combat):
        return {"error":"请先核对探索方案或进入战斗。"}
    key = next((k for k in p.get("media", []) if k.startswith("map:")), None)
    ref = next((r for r,a in media.items() if a["kind"] == "map" and key == "map:"+a["id"]), None)
    if not ref and (approved := authorized_map(module,p,key)):
        ref = "image_deployment"
        media = {**media,ref:approved}
    if not ref:
        return {"error":"底图未对当前场景公开。"}
    tokens = {"token:"+a["id"]:a["id"] for a in (module.get("resources") or []) + (module.get("assets") or [])
              if a.get("kind") == "token" and valid_id(a.get("id"))}
    units = [dict(x=u["x"], y=u["y"], side=u["side"], token=tokens.get(u.get("token")))
             for u in p.get("units") or [] if not u.get("hidden")]
    result = cue(media, reply, "show", ref)
    if result.get("queued"):
        reply["media"]["deployment"] = units
    return result


def panel_arguments(module, plan, id, secret):
    panel = prepared(module).get(plan, {}).get("panel")
    if not panel:
        return None
    return dict(id=id, secret=secret, image="", kind=panel["kind"], mode=panel["mode"],
                text=panel["text"], html=panel.get("html") or "", script=panel.get("script") or "",
                channels="\n".join(f"{k}|{v}" for k, v in (panel.get("channels") or {}).items()))


def art_ref(media: dict, key: str) -> dict | None:
    asset = media.get(key) if isinstance(key, str) and key.startswith("image") else None
    if not asset or not re.fullmatch("[a-f0-9]{64}", str(asset.get("digest", ""))):
        return None
    return dict(id=asset["id"], digest=asset["digest"], kind=asset["kind"])


def panel_of(row: dict) -> dict:
    panel = row.get("panel") or {}
    return panel if isinstance(panel, dict) else {}


def kind_of(row: dict) -> str:
    return panel_of(row).get("kind", "watch" if "怀表" in row["name"] else "item")


def version(row: dict) -> str:
    return row.get("version") or row["origin"]


def offer(line: str) -> tuple[str, int, int, str] | None:
    parts = line.split("|")
    if len(parts) != 4:
        return None
    name, price, stock, currency = parts
    if (
        not label(name, 80)
        or not label(currency, 80)
        or name == currency
        or not re.fullmatch(r"[1-9][0-9]?|100", price)
        or not re.fullmatch(r"0|[1-9][0-9]{0,3}", stock)
    ):
        return None
    return name, int(price), int(stock), currency


def bind(props: Props, game: dict, turn: dict, private: dict, data: dict) -> dict | None:
    action = turn.get("propAction")
    roll = data.get("check")
    if roll:
        saved = private.pop("pendingProp", {})
        action = saved.get("action") if saved.get("request") == roll["requestId"] else None
    if action is None:
        return None
    bad = HTTPException(409, "道具、归属或界面已变化，请跳过旧行动后重新打开。")
    if not isinstance(action, dict) or (not roll and turn.get("hostKind") != "action"):
        raise bad
    row = props.lookup(action.get("id", ""))
    actor = game["state"]["actors"][0]
    if (
        not row
        or action.get("branch") != game["id"]
        or action.get("owner") != actor["id"]
        or row["owner"] != actor["id"]
        or version(row) != action.get("version")
        or set(action) != {"id", "branch", "version", "owner", "kind", "value"}
    ):
        raise bad
    panel, kind = panel_of(row), kind_of(row)
    op, value = action["kind"], action["value"]
    if not label(value, 500):
        raise bad
    current = dict(
        id=row["id"],
        name=row["name"],
        description=row["description"],
        kind=op,
        value=value,
        panel=panel,
    )
    if op == "unlock" and kind == "lock":
        secret = private.get("propLocks", {}).get(row["id"])
        if not secret or not re.fullmatch("[0-9]{1,12}", value):
            raise bad
        current["matched"] = value == secret
    elif op == "listen" and kind == "radio":
        if (
            panel.get("scene") != game["state"]["scene"]
            or value not in panel.get("channels", {})
            or (not roll and "电池" not in actor.get("items", []))
        ):
            raise bad
    elif (op == "open" and kind == "watch") or (op == "wind" and kind in ("watch", "watch_open")):
        pass
    elif op == "extract" and kind in ("document", "terminal", "board"):
        if value not in panel.get("text", ""):
            raise bad
    elif op == "buy" and kind == "shop":
        lines = panel.get("text", "").splitlines()
        purchase = offer(value)
        if (
            roll
            or not purchase
            or lines.count(value) != 1
            or panel.get("scene") != game["state"]["scene"]
        ):
            raise bad
        name, price, stock, currency = purchase
        if stock <= 0 or actor.get("items", []).count(currency) < price:
            raise bad
        lines[lines.index(value)] = f"{name}|{price}|{stock - 1}|{currency}"
        props.reply["inventory"] = [
            dict(item=currency, action="remove", amount=price),
            dict(item=name, action="add"),
        ]
        props.reply["propChanges"] = [
            dict(id=row["id"], previous=version(row), panel=dict(panel, text="\n".join(lines)))
        ]
        current["purchased"] = name
    elif op not in ("inspect", "describe", "turn"):
        raise bad
    if op == "listen" and not roll:
        props.reply.setdefault("inventory", []).append(dict(item="电池", action="remove"))
    data["propAction"] = current
    return action


def present(
    props: Props, args: dict, media: dict, encounter: Encounter, scene: str, blocked: bool
) -> dict:
    key, kind = args["id"], args["kind"]
    grants = [c["grant"] for c in props.reply.get("propChanges", []) if "grant" in c]
    grant = next((g for g in grants if g["id"] == key), None)
    row = grant or props.lookup(key)
    if (
        not row
        or blocked
        or kind not in KINDS
        or args["mode"] not in MODES
        or not all(isinstance(v, str) for v in args.values())
        or not 0 < len(args["text"].strip()) <= 4000
        or len(args["html"]) > 16000
        or len(args["script"]) > 4000
        or len(args["channels"]) > 4000
        or (kind != "html" and (args["html"] or args["script"]))
        or (kind != "radio" and args["channels"])
        or (kind != "lock" and args["secret"])
        or any(c.get("id") == key for c in props.reply.get("propChanges", []))
    ):
        return error("请核对道具、操作结果或面板字段，同一件道具每轮只更新一次。")
    panel: dict = dict(kind=kind, mode=args["mode"], text=args["text"].strip(), schema=1)
    if kind == "shop":
        lines = panel["text"].splitlines()
        if not all(offer(line) for line in lines) or len(lines) != len(set(lines)):
            return error("每行填写商品名|单价|库存|货币名，单价 1 至 100，库存 0 至 9999。")
        panel["scene"] = scene
    if kind == "radio":
        panel.update(scene=scene, channels={})
        for line in args["channels"].splitlines():
            frequency, _, title = line.partition("|")
            if not re.fullmatch(r"(?:8[89]|9\d|10[0-7])\.\d", frequency) or not label(title, 100):
                return error("广播频率须在 88.0 到 107.9 之间，保留一位小数。")
            panel["channels"][frequency] = title
    if kind == "html":
        panel.update(html=args["html"], script=args["script"])
    art = art_ref(media, args["image"])
    if kind == "html" and not args["html"] and not args["script"]:
        return error("缺少文档或交互脚本。")
    if args["image"] and not art:
        return error("请核对公开图片与版本。")
    if kind == "lock":
        locks = encounter.state.setdefault("propLocks", {})
        secret = args["secret"] or locks.get(key, "")
        if (
            not re.fullmatch("[0-9]{1,12}", secret)
            or locks.get(key, secret) != secret
            or secret in json.dumps(panel, ensure_ascii=False)
        ):
            return error("请核对私密密码与公开内容。")
        locks[key] = secret
        encounter.changed = True
    if grant:
        grant["panel"] = panel
        if art:
            grant["art"] = art
    else:
        change = dict(id=key, previous=version(row), panel=panel)
        if art:
            change["art"] = art
        props.reply.setdefault("propChanges", []).append(change)
    return {"id": key, "updated": True}
