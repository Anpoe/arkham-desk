"""Reuse only approved player copies, with an explicit field allowlist."""

from collections import Counter
from collections.abc import Callable, Iterable
import re
from typing import Any

from pydantic import ValidationError

from . import desk_protocol, host_media, prep_tasks


def source_hash(module: dict) -> str:
    """The task must not pick up newly edited plans or permissions mid-preparation."""
    fields = ("scenePlans", "assets", "resources", "mapVersions")
    return prep_tasks.digest(prep_tasks.encode([module.get(k) for k in fields]))


def unique(rows: Iterable[dict], key: Callable[[dict], Any]) -> dict:
    """Do not silently choose between duplicate references in imported data."""
    result = {}
    for row in rows:
        if isinstance(row, dict) and (value := key(row)):
            result[value] = None if value in result else row
    return {k: v for k, v in result.items() if v is not None}


def entry_id(row: dict) -> str | None:
    return row.get("id") if isinstance(row.get("id"), str) else None


def entry_key(row: dict) -> tuple[str, str] | None:
    kind, name = row.get("kind"), row.get("name")
    if isinstance(kind, str) and isinstance(name, str) and kind and name:
        return kind, name
    return None


def bind_entries(module: dict, compiled: dict) -> dict[str, str]:
    """Map old IDs to the book, including manual links into generated notes."""
    manual = unique(module.get("entries") or [], entry_id)
    authored = unique(manual.values(), entry_key)
    targets = unique(compiled["entries"], entry_key)
    aliases = {row["id"]: targets[key]["id"] for key, row in authored.items() if key in targets}
    for source, target in aliases.items():
        old = manual[source]
        new = targets[entry_key(old)]
        for field in ("appearance", "identity", "numbers", "goal", "disclosure", "when"):
            if isinstance(old.get(field), str) and old[field]:
                new.setdefault(field, old[field])
        links = list(new.get("links", [])) if "detail" in new else []
        for link in old.get("links") or []:
            if not isinstance(link, dict) or not isinstance(link.get("to"), str):
                continue
            dest = aliases.get(link["to"])
            if dest and dest != target:
                item = dict(to=dest, label=str(link.get("label") or "关联")[:200])
                if item not in links:
                    links.append(item)
        new["links"] = links
    return aliases


def collect(module: dict) -> dict:
    entries = unique(module.get("entries") or [], entry_id)
    scenes = {
        row["id"]: row
        for (kind, _), row in unique(entries.values(), entry_key).items()
        if kind == "场景" and row.get("secret") is False
    }
    assets = []
    audio = []
    visible = {}
    for a in unique(module.get("assets") or [], entry_id).values():
        if (
            not isinstance(a, dict)
            or a.get("public") is not True
            or a.get("kind") not in ("gallery", "map")
        ):
            continue
        scene = scenes.get(a.get("entryId")) if isinstance(a.get("entryId"), str) else None
        if (
            not scene
            or not host_media.valid_id(a.get("id"))
            or not re.fullmatch(r"[0-9a-f]{64}", str(a.get("digest", "")))
        ):
            continue
        visible[scene["id"]] = dict(
            id=scene["id"], name=scene["name"], kind="场景", secret=False, text=""
        )
        assets.append(
            dict(
                id=a["id"],
                digest=a["digest"],
                entryId=scene["id"],
                kind=a["kind"],
                title="场景图片",
                public=True,
            )
        )
    for a in unique(module.get("resources") or [], entry_id).values():
        if (
            not isinstance(a, dict)
            or a.get("public") is not True
            or a.get("kind") != "audio"
            or not host_media.valid_id(a.get("id"))
        ):
            continue
        category = a.get("category")
        if category not in ("背景", "环境", "提示", "效果"):
            category = "环境"
        audio.append(dict(id=a["id"], kind="audio", title=category + "音频", category=category))
    return dict(assets=assets, resources=audio, entries=list(visible.values()))


def media_key(row: dict) -> str | None:
    if row.get("kind") in ("map", "gallery", "audio", "token") and host_media.valid_id(
        row.get("id")
    ):
        return row["kind"] + ":" + row["id"]
    return None


def usable_media(book: dict) -> set[str]:
    public = book.get("public", {})
    scenes = unique(book["entries"], entry_key)
    visible = {row["id"] for row in public.get("entries", []) if ("场景", row["name"]) in scenes}
    return {
        key
        for group in ("assets", "resources")
        for r in public.get(group, [])
        if (group == "resources" or r.get("entryId") in visible) and (key := media_key(r))
    }


def validate_plan(
    raw: dict,
    aliases: dict,
    public: set[str],
    resources: dict,
    scope: dict,
    version: str | None,
    original: str | None,
) -> tuple[dict | None, str]:
    """No new publication rights. Keep map/token references private until deployment."""
    try:
        model = desk_protocol.ScenePlan.model_validate({"entries": [], **raw})
    except ValidationError:
        return None, "方案格式无效"
    plan = model.model_dump(exclude_none=True, by_alias=True)
    terrain = model.kind in ("battle", "explore")
    if not scope["map" if terrain else "media"]:
        return None, "未授权"
    if (
        model.id != raw.get("id")
        or not model.trigger.strip()
        or (model.kind == "panel") != bool(model.panel)
    ):
        return None, "触发条件或面板缺失"
    if model.mapVersion:
        if not terrain or not original or model.mapVersion != original or not version:
            return None, "非本团地图版本"
        plan["mapVersion"] = version
    try:
        plan["entries"] = [aliases[e] for e in model.entries]
        for unit in plan.get("units", []):
            if unit.get("entry"):
                unit["entry"] = aliases[unit["entry"]]
            if unit.get("token") and (
                not terrain
                or not unit["token"].startswith("token:")
                or unit["token"] not in resources
            ):
                return None, "棋子未授权或缺失"
    except KeyError:
        return None, "条目缺失或有重名"
    image = next((v for v in model.media if v.startswith("map:")), None)
    if model.publicMap and (not terrain or model.publicMap != image):
        return None, "底图公开范围不匹配"
    if model.grid and (not terrain or model.grid.source != image):
        return None, "部署网格不匹配"
    if model.kind == "battle" and (not model.units or not image):
        return None, "部署缺少棋子或底图"
    if model.kind == "explore" and not image and not model.mapVersion:
        return None, "探索地图缺失"
    if model.kind == "cue" and not model.media:
        return None, "素材缺失"
    for key in model.media:
        if key == model.publicMap and key in resources:
            continue
        if key not in public or (version and key.startswith("map:") and key != model.publicMap):
            return None, "素材未公开、缺失或受探索范围限制"
    return plan, ""


def summarize(book: dict) -> None:
    plans = book["scenePlans"]
    ids = {p["id"] for p in plans}
    for p in plans:
        p["related"] = [k for k in p.get("related", []) if k in ids and k != p["id"]]
    book["card"]["handoff"] = dict(
        plans=len(plans), media=len(usable_media(book)), pending=len(book["pendingAssets"])
    )


def attach(book: dict, module: dict, task: dict, aliases: dict, original: str | None) -> None:
    """Only a source-bound task may opt into ready plans. Never copy to the public shell."""
    spec = task["spec"]
    enabled = "handoff_hash" in task and not spec.get("original_only")
    scope = dict(
        map=bool(enabled and spec.get("allow_map")), media=bool(enabled and spec.get("allow_media"))
    )
    public = usable_media(book)
    resources = unique(module.get("resources") or [], media_key)
    resources = {
        k: dict(id=r["id"], kind=r["kind"])
        for k, r in resources.items()
        if r["kind"] in ("map", "token") and r.get("public") is not False
    }
    if scope["map"]:
        for item in collect(module)["assets"]:
            if item["kind"] == "map":
                resources["map:" + item["id"]] = dict(
                    kind="map", id=item["id"], digest=item["digest"]
                )
    kept: list[dict] = []
    pending: list[dict] = []
    deployment: dict = {}
    if scope["map"] and module.get("mapVersion") and not original:
        pending.append(dict(reason="原地图版本不可用，需核对探索范围"))
    rows = [r for r in module.get("scenePlans") or [] if isinstance(r, dict)]
    counts = Counter(entry_id(row) for row in rows)
    for row in rows:
        if row.get("ready") is not True:
            continue
        key = entry_id(row)
        if not key or counts[key] != 1:
            pending.append(dict(reason="方案编号重复或缺失"))
            continue
        plan, reason = validate_plan(
            row, aliases, public, resources, scope, book.get("mapVersion"), original
        )
        if not plan:
            # A task which excluded manual material must not receive its IDs.
            issue = dict(reason=reason)
            if scope["map" if row.get("kind") in ("battle", "explore") else "media"]:
                issue["id"] = key[:200]
            pending.append(issue)
            continue
        for ref in [plan.get("publicMap"), *(u.get("token") for u in plan.get("units", []))]:
            if ref in resources:
                deployment[ref] = resources[ref]
        kept.append(plan)
    book.update(
        scenePlans=kept, pendingAssets=pending, deploymentResources=deployment, handoffScope=scope
    )
    summarize(book)


def for_update(fresh: dict, current: dict) -> None:
    """An edition may narrow prior rights. It cannot replace the pinned map or expand access."""
    scope = {
        key: fresh.get("handoffScope", {}).get(key, False)
        and current.get("handoffScope", {}).get(key, False)
        for key in ("map", "media")
    }
    public = fresh.get("public", {})
    for key in ("assets", "resources", "entries"):
        older = current.get("public", {}).get(key, [])
        public[key] = [a for a in public.get(key, []) if a in older]
    deployment = {
        k: r
        for k, r in fresh.get("deploymentResources", {}).items()
        if current.get("deploymentResources", {}).get(k) == r
    }
    aliases = {k: k for k in unique(fresh["entries"], entry_id)}
    kept = []
    pending = fresh.setdefault("pendingAssets", [])
    if current.get("mapVersion") != fresh.get("mapVersion"):
        pending.append(dict(reason="沿用原存档地图版本"))
    fresh["mapVersion"] = current.get("mapVersion")
    if current.get("mapSetVersion"):
        fresh["mapSetVersion"]=current["mapSetVersion"]
    else:
        fresh.pop("mapSetVersion",None)
    allowed = usable_media(fresh)
    for row in fresh.get("scenePlans", []):
        if row.get("kind") in ("battle","explore") and current.get("mapSetVersion") and row not in current.get("scenePlans",[]):
            pending.append(dict(id=row.get("id"),reason="地图方案变更只用于新团"))
            continue
        plan, reason = validate_plan(
            row,
            aliases,
            allowed,
            deployment,
            scope,
            current.get("mapVersion"),
            current.get("mapVersion"),
        )
        if plan is None:
            pending.append(dict(id=row["id"], reason=reason))
        else:
            kept.append(plan)
    fresh.update(scenePlans=kept, deploymentResources=deployment, handoffScope=scope)
    summarize(fresh)


def manifest(public: dict) -> list[dict]:
    rows = [
        dict(
            ref=a["id"],
            kind=a["kind"],
            trigger=a["entryId"],
            stop="离场",
            version=a["digest"],
            visibility="scene",
        )
        for a in public["assets"]
    ]
    for item in public["resources"]:
        rows.append(
            dict(
                ref=item["id"],
                kind=item["category"],
                trigger="主持揭露",
                stop="播放结束" if item["category"] in ("提示", "效果") else "离场或停止",
                visibility="authorized",
            )
        )
    return rows
