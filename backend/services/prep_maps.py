"""Owner-private map compilation. No writes to source maps or real game state."""

import json
import time
from contextlib import closing
from uuid import UUID
from typing import Literal
from fastapi import HTTPException
from pydantic import Field
from . import atlas, exploration, prep_visual as vis, prep_tasks as tasks
from .prep_visual import check
from .desk_protocol import ScenePlan


class Exit(tasks.Strict):
    room: atlas.Label
    target: atlas.Label
    destination: atlas.Label
    evidence: str = Field(min_length=1, max_length=240)
    one_way: bool = False
    locked: bool = False
    secret: bool = False
    key: str = ""
    skill: str = ""


class Read(tasks.Strict):
    sheet: str = ""
    offset: int = Field(default=0, ge=0)


class Window(Read):
    version: str
    request_id: UUID
    box: tuple[float, float, float, float]


class Anchor(Read):
    target: atlas.Label
    points: list[tuple[atlas.Point, atlas.Point]] = Field(min_length=3, max_length=32)


class Step(tasks.Strict):
    action: Literal["move", "discover", "unlock", "open", "close", "lock", "break"]
    target: atlas.Label
    success: bool = False
    skill: str = ""
    budget: float = Field(default=0, ge=0, le=10000, allow_inf_nan=False)


class Trial(Read):
    steps: list[Step] = Field(default_factory=list, max_length=100)
    items: list[atlas.Label] = Field(default_factory=list, max_length=50)


class Work(tasks.Strict):
    deployment: ScenePlan | None = None
    share_grid: bool = False
    sheet: str = ""
    version: str = ""
    request_id: UUID | None = None
    title: str = Field(default="", max_length=100)
    group: str = Field(default="", max_length=100)
    variant: str = Field(default="", max_length=100)
    plan: atlas.Plan | None = None
    scale: float | None = Field(default=None, gt=0, le=1000, allow_inf_nan=False)
    unit: Literal["m", "ft"] | None = None
    entry: str = ""
    door: str = ""
    locked: bool | None = None
    secret: bool | None = None
    evidence: str = Field(default="", max_length=500)
    scenes: list[str] | None = Field(default=None, max_length=100)
    exits: list[Exit] | None = Field(default=None, max_length=60)
    mode: Literal["参考", "探索", "线索", "战斗", "区域"] | None = None
    box: tuple[float, float, float, float] | None = None
    offset: int = Field(default=0, ge=0)
    enable: bool | None = None
    revision: int | None = None


MODELS = {
    "map_list": Read,
    "map_inspect": Read,
    "map_view": Window,
    "map_patch": Work,
    "map_align": Anchor,
    "map_trial": Trial,
}
ACTIONS = {
    "map_align": "按 sheet、target 和至少三对同单位坐标 points 验算正逆变换、残差，不自动覆盖。",
    "map_trial": "隔离试跑 sheet，steps 依次指定通道操作或移动目的房号，返回玩家响应和失败轨迹。",
    "map_list": "读取本任务私有图面清单及版本。",
    "map_inspect": "按 sheet 读取单图、稳定房号、玩家投影、试跑和局部疑点。",
    "map_patch": "按 sheet、version、request_id 和 evidence 提交局部修订。仅 KP 可批准启用。",
    "map_view": "仅查看已授权 PDF 地图局部。填 sheet、box、request_id，计入原有视觉预算。",
}


def safe_plan(p):
    # Only the exploration geometry is approved. No image bits, automatic
    # consequences or labels from the keeper's edition go to the board.
    p = p.model_copy(deep=True)
    p.sourceId = ""
    for r in p.rooms:
        r.private = True
        r.tile = ""
        r.texture = []
        r.furniture = []
        r.reward = r.clue = r.event = r.skill = ""
        r.damage = 0
    return p


def exercise(p):
    errors = p.issues()
    if errors:
        return dict(errors=errors, checks=[], reachable=[], player=None)
    q = safe_plan(p)

    def board():
        return exploration.Board(q, atlas.digest(q.model_dump(mode="json")), {}, {}, {}, [], "coc")

    sim = board()
    initial = sim.view()
    checks = []
    rooms = sim.rooms
    reached = {q.start}
    for d in q.links:
        if d.uncertain or d.kind in ("wall", "window"):
            continue
        if (
            d.via
            and d.kind != "stairs"
            and any(
                exploration.crosses(rooms[x].center(), d.via, a, b)
                and not exploration.on(d.via, a, b)
                for a, b in sim.walls(rooms[d.a].floor)
                for x in (d.a, d.b)
            )
        ):
            errors.append("入口穿墙 · " + d.id)
        if (
            not d.via
            and d.kind != "stairs"
            and any(
                exploration.crosses(rooms[d.a].center(), rooms[d.b].center(), a, b)
                for a, b in sim.walls(rooms[d.a].floor)
            )
        ):
            errors.append("缺少门洞依据 · " + d.id)
        if (
            d.via
            and d.kind != "stairs"
            and not any(atlas.geometry.contains(rooms[x].points, d.via) for x in (d.a, d.b))
        ):
            errors.append("通道位置偏离区域 · " + d.id)
        if d.secret or d.locked:
            action = "discover" if d.secret else "unlock"
            before = sim.door(d).copy()
            sim.operate(action, d.a, d.id, "pc", False)
            if sim.door(d) != before:
                errors.append("失败后状态改变 · " + d.id)
            checks.append("失败保持关闭 · " + d.id)
        if d.secret and not d.skill:
            errors.append("密道发现条件待核 · " + d.id)
        if d.locked and not (d.skill or d.key):
            errors.append("开锁条件待核 · " + d.id)
    while True:
        n = len(reached)
        for d in q.links:
            if d.uncertain or d.kind in ("wall", "window"):
                continue
            if d.a not in reached and (d.oneWay or d.b not in reached):
                continue
            start = d.a if d.a in reached else d.b
            if d.locked and d.key and not d.skill:
                available = any(r.id in reached and r.reward == d.key for r in p.rooms)
                if not available:
                    continue
                sim.items = [d.key]
            sim.check = {"skill": d.skill}
            if not sim.door(d)["found"]:
                sim.operate("discover", start, d.id, "pc", True)
            if sim.door(d)["locked"]:
                sim.operate("unlock", start, d.id, "pc", True)
            if not sim.door(d)["opened"]:
                sim.operate("open", start, d.id, "pc", True)
            if sim.walk(d, start):
                reached.update([d.a, d.b])
        if len(reached) == n:
            break
    for d in q.links:
        if d.locked and d.key and not d.skill and sim.door(d)["locked"]:
            errors.append("钥匙来源不可达 · " + d.id)
    for r in p.rooms:
        if r.required and r.id not in reached:
            errors.append("必经区域不可达 · " + r.name)
    checks.extend(["入口玩家投影", "可达 %d / %d" % (len(reached), len(rooms))])
    return dict(errors=errors, checks=checks, reachable=sorted(reached), player=initial)


def assess(db, owner, t, row, p):
    row["plan_version"] = atlas.save(db, owner, t["draft_id"], p) if p else ""
    result = exercise(p) if p else dict(errors=[], checks=[], reachable=[])
    result.pop("player", None)
    issues = list(row.get("sourceIssues", [])) + result.pop("errors")
    if p:
        issues += ["通道待核 · " + d.id for d in p.links if d.uncertain]
        if not row.get("verified"):
            issues += p.notes[:40]
    elif row["mode"] in ("探索", "战斗", "区域"):
        issues.append("尚无核实的区域和入口")
    row.update(trial=result, issues=issues)
    row["status"] = (
        "阻塞"
        if row.get("missing")
        else "待核"
        if issues
        else "可用"
        if row.get("enabled")
        else "已验待授权"
        if p and row["mode"] in ("探索", "区域")
        else "主持参考"
    )
    row["battle"] = "不适用" if row["mode"] != "战斗" else "待定位"
    if row["mode"] == "战斗" and (not p or not p.scale or p.grid == "free"):
        row["battle"] = "比例待核"


def summary(m):
    return dict(
        version=m.get("version", ""),
        default=m.get("default", ""),
        sheets=[
            {
                k: v
                for k, v in r.items()
                if k not in ("snapshot", "trial", "projection", "deployment")
            }
            for r in m["sheets"].values()
        ],
        scenes=m["scenes"],
        pending=m.get("proposal", {}).get("sheet"),
        undo=m.get("undo", {}).get("sheet"),
        extra=m.get("extra", 0),
    )


def store(db, owner, t, m, book=None):
    body = {k: m.get(k) for k in ("sheets", "default", "scenes", "runtime")}
    m["version"] = atlas.digest(body)
    vis.schema(db)
    vis.save(db, owner, dict(id="map-set-" + m["version"], **body))
    m["id"] = "maps-" + t["id"]
    vis.save(db, owner, m)
    t["map_set_version"] = m["version"]
    if book is not None:
        book["mapSetVersion"] = m["version"]
        if not t.get("audit"):
            return
        t["audit"]["toolResults"]["地图图面"] = len(m["sheets"])
        t["audit"]["toolResults"]["地图待核"] = sum(bool(r["issues"]) for r in m["sheets"].values())


def find(db, owner, t):
    m = vis.load(db, owner, "maps-" + t["id"])
    check(m["version"] == t["map_set_version"], "地图清单已更新。")
    return m


def load(db, owner, t, r):
    p = atlas.load(db, owner, t["draft_id"], r["plan_version"])
    check(not r["plan_version"] or p, "图面版本缺失，请恢复配套备份。")
    return p


def images(db, owner, t, m):
    if not t.get("visual"):
        return
    v = vis.load(db, owner, t["id"])
    for a in v["assets"].values():
        if a["category"] != "地图":
            continue
        key = "pdf-" + a["id"]
        if key in m["sheets"] and m["sheets"][key]["asset_version"] == a["version"]:
            continue
        row = dict(
            id=key,
            title=a["title"],
            group=key,
            variant="主持原图",
            kind="PDF",
            mode="参考",
            page=a["page"],
            asset=a["id"],
            asset_version=a["version"],
            digest=a["digest"],
            width=a["width"],
            height=a["height"],
            evidence=a["evidence"],
            sourceIssues=[] if a["state"] == "接受" else ["原图尚未复核"],
            entries=a["entries"],
            scenes=[],
            exits=[],
            handoff=a.get("map_input"),
        )
        if a["spread"]:
            row["sourceIssues"].append("跨页接缝待核")
        p = None
        if a.get("survey"):
            from .prep_map_survey import convert

            p = convert(row, a["survey"])
        assess(db, owner, t, row, p)
        m["sheets"][key] = row


def compile_set(db, user, t, module, book, aliases, text_plan):
    from ..routers.table_maps import metadata
    from . import prep_stages

    owner = user.id
    scenes = (
        prep_stages.arrangements(t, prep_stages.records(db, t))
        if t.get("definition") and t.get("audit")
        else []
    )
    m = dict(
        sheets={},
        scenes=[x for x in scenes if x["kind"] in ("explore", "battle")],
        default="",
        runtime=book.get("mapVersion"),
    )
    images(db, owner, t, m)
    if t.get("visual"):
        row = db.execute(
            "SELECT body FROM prep_visual WHERE owner=? AND id=?", (owner, "map-review-" + t["id"])
        ).fetchone()
        if row:
            m["extra"] = json.loads(row[0]).get("extra", 0)

    def add(key, title, kind, p, **kw):
        r = dict(
            id=key,
            title=title,
            group=key,
            kind=kind,
            variant=kind,
            mode="探索",
            scenes=[],
            exits=[],
            **kw,
        )
        if p:
            r["entries"] = [
                a
                for a, b in book.get("archiveRefs", {}).items()
                if any(room.entry == b for room in p.rooms)
            ]
        assess(db, owner, t, r, p)
        m["sheets"][key] = r
        return r

    if (
        t["spec"].get("allow_map")
        and not t["spec"].get("original_only")
        and not t["spec"].get("visual_only")
    ):
        for version in dict.fromkeys(
            [
                module.get("mapVersion"),
                *(
                    x if isinstance(x, str) else x.get("version")
                    for x in module.get("mapVersions") or []
                    if isinstance(x, (str, dict))
                ),
            ]
        ):
            if not version:
                continue
            p = atlas.load(db, owner, t["spec"]["module"], version)
            if p:
                for room in p.rooms:
                    room.entry = aliases.get(room.entry, "")
            r = add(
                "plan-" + version,
                "已存探索 · " + version[:6],
                "人工版本",
                p,
                original=version,
                missing=not p,
                verified=True,
            )
            if (
                version == module.get("mapVersion")
                and p
                and not r["issues"]
                and r["plan_version"] == m["runtime"]
            ):
                r.update(enabled=True, status="可用")
                m["default"] = r["id"]
        for a in (module.get("assets") or []) + (module.get("resources") or []):
            if not isinstance(a, dict) or a.get("kind") != "map" or not a.get("id"):
                continue
            key = "library-" + a["id"]
            if key in m["sheets"]:
                continue
            try:
                meta = metadata(user, a["id"])
                p = atlas.build({}, meta) if meta and meta.get("data") else None
                if p and all(r.inferred for r in p.rooms):
                    p = None
            except (HTTPException, ValueError, OSError, TypeError, KeyError, IndexError):
                meta = p = None
            r = add(
                key,
                a.get("name") or a.get("title") or "地图库 · " + a["id"][:8],
                "VTT" if p else "地图库",
                p,
                library_map_id=a["id"],
                snapshot=meta,
                revision=atlas.digest(meta),
                sourceIssues=["核对入口、房号和图层配准"] if p else ["缺少可核对的几何"],
            )
            for scene in book.get("scenePlans", []):
                if "map:" + a["id"] in scene.get("media", []):
                    r["scenes"].append(scene["id"])
                    if scene["kind"] == "battle":
                        r.update(mode="战斗", battle=battle_check(scene))
    if text_plan:
        was_default = m.get("runtime") == atlas.digest(safe_plan(text_plan).model_dump(mode="json"))
        for room in text_plan.rooms:
            matches = [
                e["id"]
                for e in book.get("entries", [])
                if e.get("kind") in ("地点", "区域", "场景", "房间") and e.get("name") == room.name
            ]
            if len(matches) == 1 and not room.entry:
                room.entry = matches[0]
        if was_default:
            m["runtime"] = book["mapVersion"] = atlas.save(
                db, owner, t["draft_id"], safe_plan(text_plan)
            )
        r = add("text", "地点与路线 · 非等比示意", "文字", text_plan)
        if (
            not m["default"]
            and m["runtime"]
            and not r["issues"]
            and m["runtime"]
            in (r["plan_version"], atlas.digest(safe_plan(text_plan).model_dump(mode="json")))
        ):
            r.update(enabled=True, status="可用")
            m["default"] = "text"
    for scene in m["scenes"]:
        options = [
            r for r in m["sheets"].values() if set(scene["entries"]) & set(r.get("entries", []))
        ]
        if len(options) == 1:
            options[0]["scenes"].append(scene["id"])
    if m["sheets"]:
        store(db, owner, t, m, book)
    return m


def battle_check(scene):
    from . import battle_grid

    if not scene.get("publicMap"):
        return "待核公开范围"
    if not scene.get("grid") or not scene.get("units"):
        return "待定位"
    try:
        g = battle_grid.grid(scene, scene["publicMap"].removeprefix("map:"))
        f = battle_grid.Field(g)
        cells = [f.cell(u) for u in scene["units"]]
        if len(cells) != len(set(cells)) or set(cells) & f.blocked:
            return "部署冲突"
        if any(not 0 <= c < f.cols * f.rows for k in ("blocked", "rough", "cover") for c in g[k]):
            return "地形越界"
        if g["mode"] != "strict":
            return "辅助网格"
        return "可用"
    except (ValueError, KeyError, TypeError):
        return "网格待核"


def combine(db, owner, t, m):
    # Compile all linked sheets into one pinned Board. Discovery and opened
    # doors then live in the normal exploration checkpoint on backtracking.
    root = m["default"]
    if not root:
        return None
    queue = [root]
    ids = {}
    rooms = []
    links = []
    layers = {}
    gates = []
    scales = set()
    start = None
    while queue:
        key = queue.pop(0)
        if key in ids:
            continue
        r = m["sheets"].get(key)
        check(r and not r["issues"] and r.get("enabled"), "出口指向未启用或待核图面。")
        p = load(db, owner, t, r)
        check(p, "缺少区域")
        if not r["exits"] and key == root:
            return safe_plan(p)
        check(len({room.floor for room in p.rooms}) == 1, "跨图连接需要单层图面。")
        index = len(ids) + 1
        prefix = "s" + str(index) + "-"
        ids[key] = {room.id: prefix + atlas.digest(room.id)[:16] for room in p.rooms}
        scales.add((p.grid, p.scale, p.unit))
        layers[index] = atlas.Layer(walls=p.walls, lights=p.lights)
        if key == root:
            start = ids[key][p.start]
        for room in p.rooms:
            rooms.append(room.model_copy(update=dict(id=ids[key][room.id], floor=index)))
        for d in p.links:
            links.append(
                d.model_copy(
                    update=dict(
                        id=prefix + atlas.digest(d.id)[:16], a=ids[key][d.a], b=ids[key][d.b]
                    )
                )
            )
        for x in r["exits"]:
            gates.append((key, x))
            queue.append(x["target"])
    check(len(scales) == 1, "图面比例不一致，不能共用行动计量。")
    for src, x in gates:
        dest = x["target"]
        check(
            src != dest and x["room"] in ids[src] and x["destination"] in ids[dest],
            "跨图端点缺失。",
        )
        links.append(
            atlas.Passage(
                id="exit-" + atlas.digest([src, x])[:20],
                a=ids[src][x["room"]],
                b=ids[dest][x["destination"]],
                kind="stairs",
                source=x["evidence"],
                locked=x["locked"],
                secret=x["secret"],
                key=x["key"],
                skill=x["skill"],
                oneWay=x["one_way"],
            )
        )
    grid, scale, unit = scales.pop()
    check(len(rooms) <= 160 and len(links) <= 400, "组合地图超过探索画布容量。")
    plan = atlas.Plan(
        start=start, rooms=rooms, links=links, grid=grid, scale=scale, unit=unit, layers=layers
    )
    errors = exercise(plan)["errors"]
    check(not errors, "；".join(errors))
    return safe_plan(plan)


def write_book(db, owner, t, m, book):
    if book is None:
        store(db, owner, t, m)
    else:
        if m.get("runtime"):
            book["mapVersion"] = m["runtime"]
        else:
            book.pop("mapVersion", None)
        book["card"]["mapReady"] = bool(m.get("runtime"))
        if "scenePlans" in book and "pendingAssets" in book:
            from . import prep_media

            prep_media.summarize(book)
        t["card"] = book["card"]
        store(db, owner, t, m, book)
        t["version"] = tasks.digest(tasks.encode(book))
        db.execute(
            "UPDATE prep_books SET version=?,book=? WHERE owner=? AND task=?",
            (t["version"], tasks.encode(book), owner, t["id"]),
        )
    t.pop("trial", None)
    t.pop("preview", None)
    tasks.save(db, owner, t)


def publish(db, owner, t, mid, result):
    m = find(db, owner, t)
    from . import prep_launch

    book = prep_launch.load_book(db, owner, t)
    refs = {v: k for k, v in book.get("archiveRefs", {}).items()}

    def copy(version):
        plan = atlas.load(db, owner, t["draft_id"], version)
        check(plan, "地图版本缺失，请恢复配套备份。")
        for room in plan.rooms:
            if room.entry:
                room.entry = refs.get(room.entry, "")
        return atlas.save(db, owner, mid, plan)

    versions = []
    if m.get("runtime"):
        result["mapVersion"] = copy(m["runtime"])
        versions.append(result["mapVersion"])
    else:
        result.pop("mapVersion", None)
    approved = {
        r["deployment"]["id"]: r["deployment"]
        for r in m["sheets"].values()
        if r.get("deployment") and r.get("battle") == "可用"
    }
    for scene in result.get("scenePlans", []):
        if scene["kind"] == "battle":
            if scene["id"] in approved:
                import copy as copier

                spec = copier.deepcopy(approved[scene["id"]])
                spec["entries"] = [refs[x] for x in spec["entries"]]
                for unit in spec["units"]:
                    if unit.get("entry"):
                        unit["entry"] = refs[unit["entry"]]
                scene.update(spec)
            elif scene["id"] in {s["id"] for s in m["scenes"]}:
                scene["ready"] = False
            continue
        if scene["kind"] != "explore":
            continue
        rows = [
            r
            for r in m["sheets"].values()
            if scene["id"] in r["scenes"] and r.get("enabled") and not r["issues"]
        ]
        if len(rows) == 1:
            p = safe_plan(load(db, owner, t, rows[0]))
            version = copy(atlas.save(db, owner, t["draft_id"], p))
            scene.update(mapVersion=version, ready=True)
            versions.append(version)
        elif scene["id"] in {s["id"] for s in m["scenes"]}:
            scene.pop("mapVersion", None)
            scene["ready"] = False
    result["mapVersions"] = list(dict.fromkeys(versions))
    result["mapSetVersion"] = m["version"]


def verify(db, owner, t, book):
    if not book.get("mapSetVersion"):
        return
    m = find(db, owner, t)
    check(m["version"] == book["mapSetVersion"] and book.get("mapVersion") == m.get("runtime"))
    snapshot = vis.load(db, owner, "map-set-" + m["version"])
    snapshot.pop("id")
    check(
        atlas.digest(snapshot) == m["version"] and all(m.get(k) == v for k, v in snapshot.items()),
        "地图清单校验失败。",
    )
    for r in m["sheets"].values():
        if r.get("enabled"):
            check(not r["issues"] and load(db, owner, t, r), "已启用图面缺失。")
            if r.get("asset"):
                a = vis.load(db, owner, t["id"])["assets"].get(r["asset"])
                check(
                    a and a["digest"] == r["digest"] and a["version"] == r["asset_version"],
                    "地图已被重裁。",
                )
                vis.pixels(db, owner, a["digest"])
    for scene in book.get("scenePlans", []):
        if scene.get("mapVersion"):
            check(atlas.load(db, owner, t["draft_id"], scene["mapVersion"]), "场景地图缺失。")


def detail(db, owner, t, r, local=False):
    p = load(db, owner, t, r)
    data = dict(
        sheet=r, plan=p.model_dump(mode="json") if p else None, trial=exercise(p) if p else None
    )
    if local and r.get("snapshot"):
        meta = r["snapshot"]
        data["url"] = meta.get("image_url")
    if local and r.get("digest"):
        try:
            data["image"] = vis.preview(vis.pixels(db, owner, r["digest"]), 1600)[0]["data"]
        except HTTPException:
            data["error"] = "原图缺失，请恢复配套备份。"
    data["sheet"] = {k: v for k, v in r.items() if k != "snapshot"}
    if local and r.get("snapshot"):
        data["sheet"].update(width=meta.get("pixel_width"), height=meta.get("pixel_height"))
    return data


def propose(db, owner, t, m, r, b, local):
    import copy

    check(b.evidence.strip(), "请填写依据或修订说明。", 422)
    check(local or b.enable is None, "仅主持可以启用地图。", 403)
    p = b.plan or load(db, owner, t, r)
    out = copy.deepcopy(r)
    for key in ["title", "variant", "group", "mode", "scenes", "exits"]:
        if key in b.model_fields_set and getattr(b, key) is not None:
            out[key] = b.model_dump(mode="json")[key]
    if b.scenes is not None:
        check(
            set(b.scenes) <= ({s["id"] for s in m["scenes"]} | set(r["scenes"])),
            "场景不属于这次备团。",
        )
    if "scale" in b.model_fields_set:
        check(p and r["kind"] != "文字", "文字示意不支持精确格距。")
        p.scale = b.scale
        if b.unit:
            p.unit = b.unit
    if b.entry or b.door:
        check(p, "请先确认图面。")
    if b.entry:
        check(any(x.id == b.entry for x in p.rooms), "入口不存在。")
        p.start = b.entry
    if b.door:
        d = next((d for d in p.links if d.id == b.door), None)
        check(d, "通道不存在。")
        for name in ("locked", "secret"):
            if getattr(b, name) is not None:
                setattr(d, name, getattr(b, name))
        d.uncertain = False
        if d.locked or d.secret:
            d.opened = False
        d.source = b.evidence[:240]
    if b.plan:
        check(
            not p.layers and all(x.source.strip() for x in p.rooms + p.links),
            "每个区域、通道都要有依据。",
        )
        check(
            not any(
                x.tile or x.reward or x.damage or x.furniture or x.event or x.clue for x in p.rooms
            ),
            "不可通过地图修订新增事件、图像或结算。",
        )
        p.sourceId = ""
        if t.get("version"):
            from .prep_launch import load_book

            refs = load_book(db, owner, t).get("archiveRefs", {})
            for x in p.rooms:
                if x.entry:
                    check(x.entry in refs or x.entry in refs.values(), "关联对象不存在。")
                    x.entry = refs.get(x.entry, x.entry)
    if b.enable or (local and (b.plan or b.entry)):
        check(not r.get("missing"), "原件缺失。")
        if r.get("asset"):
            check(
                vis.load(db, owner, t["id"])["assets"][r["asset"]]["state"] == "接受",
                "请先核对原图。",
            )
        out.update(sourceIssues=[], verified=True)
    out.update(note=b.evidence, enabled=bool(b.enable))
    if not local and b.plan:
        out["sourceIssues"] = list(
            dict.fromkeys([*out.get("sourceIssues", []), "主持核对几何与依据"])
        )
    if b.enable:
        check(p and out["mode"] in ("探索", "区域"), "请选择探索图面并配置入口。")
    assess(db, owner, t, out, p)
    if b.deployment:
        propose_battle(db, owner, t, m, out, b)
    elif r.get("deployment"):
        out["battle"] = r["battle"]
    if b.enable:
        check(not out["issues"], "；".join(out["issues"][:4]))
    return out


def perform(db, user, t, m, action, b, local=False):
    owner = user.id
    if action == "map_list":
        return summary(m)
    r = m["sheets"].get(b.sheet)
    check(r, "请先选择清单中的图面。", 404)
    if action == "map_align":
        check(b.target in m["sheets"] and b.sheet != b.target, "请选择不同的参考图面。")
        return align(b.points)
    if action == "map_trial":
        return simulate(load(db, owner, t, r), b.steps, b.items)
    if action == "map_inspect":
        result = detail(db, owner, t, r, local)
        if r.get("asset") and not local:
            from .prep_map_survey import lines

            page = next(p for p in vis.source(db, owner, t)["pages"] if p["page"] == r["page"])
            a = vis.load(db, owner, t["id"])["assets"][r["asset"]]
            strokes = lines(a, page)
            result["vectors"] = dict(
                candidates=strokes[b.offset : b.offset + 60],
                total=len(strokes),
                limited=page.get("limited", False),
            )
        prop = m.get("proposal")
        if prop and prop["sheet"] == r["id"]:
            result.update(
                proposal=detail(db, owner, t, prop["after"], local), proposal_id=prop["id"]
            )
        return result
    check(b.request_id, "需要请求编号。", 422)
    token = str(b.request_id)
    req = atlas.digest([action, b.model_dump(mode="json")])
    old = m.setdefault("receipts", {}).get(token)
    if old:
        check(old == req, "请求编号已被使用。")
        return dict(reused=True, version=m["version"])
    check(b.version == m["version"], "地图版本已变化，请重新读取。")
    if action == "map_view":
        check(
            not local
            and b.box
            and r.get("asset")
            and t["state"] == "active"
            and t["expires"] > time.time(),
            "仅限有效图像任务。",
            403,
        )
        s = vis.source(db, owner, t)
        vis.verify_access(user, s)
        v = vis.load(db, owner, t["id"])
        result = vis.packet(
            db, owner, t, s, v, dict(kind="reviews", items=[r["asset"]]), vis.Work(box=b.box)
        )
        vis.refresh(db, owner, t, s, v)
        m["extra"] = m.get("extra", 0) + 1
    elif action == "map_patch":
        check(not m.get("proposal"), "请先处理上次修订。")
        out = propose(db, owner, t, m, r, b, local)
        m["proposal"] = dict(id=token, sheet=r["id"], after=out)
        result = dict(request_id=token, issues=out["issues"], status=out["status"])
    else:
        check(local and action in ("apply", "reject", "undo"), "需要主持确认。", 403)
        from . import prep_launch

        book = prep_launch.load_book(db, owner, t) if t.get("version") else None
        if action == "undo":
            check(not m.get("proposal") and m.get("undo", {}).get("sheet") == b.sheet)
            undo = m.pop("undo")
            m.update(undo["before"])
            if book is not None:
                book["scenePlans"] = undo["plans"]
                book["deploymentResources"] = undo.get("deployment", {})
                from . import prep_media

                if "pendingAssets" in book:
                    prep_media.summarize(book)
        else:
            prop = m.get("proposal")
            check(prop and prop["sheet"] == b.sheet and b.entry == prop["id"], "提案已变化。")
            m.pop("proposal")
            if action == "apply":
                import copy

                m["undo"] = dict(
                    sheet=r["id"],
                    before=copy.deepcopy({k: m.get(k) for k in ("sheets", "default", "runtime")}),
                    plans=book.get("scenePlans", []) if book else [],
                    deployment=copy.deepcopy(book.get("deploymentResources", {})) if book else {},
                )
                after = prop["after"]
                if after.get("deployment") and after.get("battle") == "已验待授权":
                    apply_battle(db, owner, t, after, book, b)
                m["sheets"][r["id"]] = after
                if after.get("enabled"):
                    m["default"] = r["id"]
                elif m.get("default") == r["id"]:
                    m["default"] = ""
                elif r.get("enabled") and m["default"]:
                    check(
                        not any(
                            x["target"] == r["id"]
                            for y in m["sheets"].values()
                            if y.get("enabled")
                            for x in y["exits"]
                        ),
                        "请先解除跨图连接。",
                    )
                if after.get("enabled") or r.get("enabled"):
                    plan = combine(db, owner, t, m)
                    m["runtime"] = atlas.save(db, owner, t["draft_id"], plan) if plan else None
                if book is not None:
                    book["scenePlans"] = [
                        x
                        for x in book.get("scenePlans", [])
                        if x.get("kind") != "explore"
                        or not x.get("mapVersion")
                        or x["mapVersion"] == m["runtime"]
                    ]
        if action != "reject":
            write_book(db, owner, t, m, book)
            sync_edition(db, owner, t, b)
        result = dict(version=m["version"])
    m["receipts"][token] = req
    vis.save(db, owner, m)
    tasks.save(db, owner, t)
    return result


def sync_edition(db, owner, t, b):
    from ..routers import table_data

    mid = "edition-" + t["id"]
    row = db.execute(
        "SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?", (owner, mid)
    ).fetchone()
    if not row:
        return
    revision = table_data.revision(db, owner)
    check(b.revision == revision, "副本已变化，请保存后重新确认。")
    doc = json.loads(row[0])
    publish(db, owner, t, mid, doc)
    db.execute(
        "UPDATE library SET body=? WHERE owner=? AND kind='modules' AND id=?",
        (tasks.encode(doc), owner, mid),
    )
    db.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)", (owner, revision + 1))


def run(user, key, action, b, local=False, executor=None):
    from ..routers import table_data
    from . import prep_launch

    with closing(table_data.connect()) as db, db:
        tasks.begin(db)
        t = tasks.load(db, user.id, key)
        check(
            t["generation"] == table_data.scope(user)["generation"]
            and t["state"] in ("active", "completed", "launched"),
            "当前任务不可用。",
            403,
        )
        if executor is not None or t["state"] == "active":
            check(
                t["state"] == "active"
                and t["expires"] > time.time()
                and (not executor or t["executor"] == executor),
                "授权已失效。",
                403,
            )
        if action in ("apply", "reject", "undo", "map_patch"):
            check(t["state"] == "completed" and not t.get("branch"), "只能修订尚未开团的成果。")
        if t["state"] == "active":
            from ..routers import prep_worker

            prep_worker.validate(db, user, t)
            check(local or t["executor"] == "desktop-" + t["id"], "仅任务执行端能看图。", 403)
            check(action != "map_view" or not local)
            return active(db, user, t, action, b)
        if not t.get("map_set_version"):
            book = prep_launch.load_book(db, user.id, t) if t.get("version") else None
            module = tasks.read_module(db, user.id, t["spec"])
            from . import prep_media

            if t.get("handoff_hash") and prep_media.source_hash(module) != t["handoff_hash"]:
                module = {}
            previous = (
                atlas.load(db, user.id, t["draft_id"], book.get("mapVersion")) if book else None
            )
            m = compile_set(db, user, t, module, book or {}, {}, previous)
            if m["sheets"]:
                tasks.save(db, user.id, t)
        else:
            m = find(db, user.id, t)
        result = perform(db, user, t, m, action, b, local)
        if local:
            result.update(
                revision=table_data.revision(db, user.id), editable=t["state"] == "completed"
            )
        return result


def active(db, user, t, action, b):
    check(
        t["state"] == "active"
        and t["expires"] > time.time()
        and t.get("visual")
        and not t["visual"].get("work"),
        "请先完成图像校样。",
    )
    check(action != "map_patch", "完成后才可提交局改。")
    m = dict(sheets={}, scenes=[], default="")
    images(db, user.id, t, m)
    m.update(id="map-review-" + t["id"], version=atlas.digest(m["sheets"]))
    vis.schema(db)
    row = db.execute(
        "SELECT body FROM prep_visual WHERE owner=? AND id=?", (user.id, m["id"])
    ).fetchone()
    if row:
        saved = json.loads(row[0])
        m.update(receipts=saved.get("receipts", {}), extra=saved.get("extra", 0))
    return perform(db, user, t, m, action, b)


def rehearsal(db, t):
    if not t.get("visual"):
        return []
    m = dict(sheets={})
    images(db, t["owner_visual"], t, m)
    return [
        dict(
            title=r["title"],
            page=r["page"],
            mode=r["mode"],
            issues=r["issues"][:5],
            checks=r["trial"]["checks"],
        )
        for r in m["sheets"].values()
    ][:50]


def image_changed(db, owner, t, v, change, undo, book):
    before, after = (
        (change["after"], change["before"]) if undo else (change["before"], change["after"])
    )
    if "地图" not in (before["category"], after["category"]):
        return
    key = "pdf-" + before["id"]
    if not t.get("map_set_version"):
        m = dict(sheets={}, scenes=[], default="", runtime=book.get("mapVersion") if book else None)
    else:
        m = find(db, owner, t)
    r = m["sheets"].get(key)
    check(not m.get("proposal"), "请先处理待确认的地图修订。")
    check(
        not r
        or not r.get("enabled")
        or (after["category"] == "地图" and before["digest"] == after["digest"]),
        "请先在地图复核中停用此图，再改变裁剪。",
    )
    if undo and change.get("map_before") and m["version"] == change.get("map_after"):
        m["sheets"][key] = change["map_before"]
    elif r and before["digest"] == after["digest"] and after["category"] == "地图":
        if not undo:
            change["map_before"] = dict(r)
        r.update(
            title=after["title"],
            entries=after["entries"],
            asset_version=after["version"],
            handoff=after.get("map_input"),
        )
    else:
        if not undo and r:
            change["map_before"] = r
        m["sheets"].pop(key, None)
        vis.save(db, owner, v)
        images(db, owner, t, m)
    m.pop("undo", None)
    store(db, owner, t, m, book)
    if not undo:
        change["map_after"] = m["version"]


def check_metadata(user, t, db):
    if not t.get("map_set_version"):
        return
    from ..routers.table_maps import metadata

    for r in find(db, user.id, t)["sheets"].values():
        if r.get("library_map_id") and (r.get("enabled") or r.get("battle") == "可用"):
            meta = metadata(user, r["library_map_id"])
            check(
                meta and atlas.digest(meta) == r["revision"],
                "地图底图或 VTT 版本变化，请重新核对。",
            )


def battle_preview(scene):
    """Simulate a deployment against the same projection as a real encounter."""
    from types import SimpleNamespace
    from . import host_deployment

    image = scene["publicMap"][4:]
    state = dict(combat=dict(id="trial", round=1, order=["pc"], current="pc"))
    seat = SimpleNamespace(
        module_data=dict(scenePlans=[scene], resources=[dict(kind="map", id=image)]),
        scene="开场",
        reply={},
        media={},
        encounter=SimpleNamespace(state=state, stats={}, npcs={}, allies={}),
    )
    attached = host_deployment.attach(seat, scene["id"])
    check("error" not in attached, "无法试跑布阵。")
    projected = host_deployment.project(seat)
    check(
        projected and len(projected["units"]) == sum(not u.get("hidden") for u in scene["units"]),
        "部署投影不符。",
    )
    return projected


def propose_battle(db, owner, t, m, r, b):
    from .prep_launch import load_book
    from . import prep_media

    module = tasks.read_module(db, owner, t["spec"])
    book = load_book(db, owner, t)
    check(
        book.get("handoffScope", {}).get("map") and r.get("library_map_id") and r.get("snapshot"),
        "仅可引用已授权的地图库底图。",
    )
    check(r["snapshot"]["map_id"] == r["library_map_id"], "底图与 VTT 变体尚未配准。")
    target = next(
        (x for x in m["scenes"] if x["kind"] == "battle" and x["id"] == b.deployment.id), None
    )
    check(target and target["trigger"] == b.deployment.trigger, "须使用已归档遭遇及原触发条件。")
    ref = "map:" + r["library_map_id"]
    scene = b.deployment.model_dump(exclude_none=True)
    check(
        scene["kind"] == "battle"
        and scene["media"] == [ref]
        and not scene.get("mapVersion")
        and not scene.get("panel"),
        "布阵仅引用当前图面。",
    )
    scene.update(
        publicMap=ref,
        ready=True,
        name=target["name"],
        entries=target["entries"],
        notes=target["notes"],
        related=[],
    )
    check(
        scene.get("units") and all(u["side"] == "玩家" or u.get("entry") for u in scene["units"]),
        "非玩家单位需要条目依据。",
    )
    assets = {
        prep_media.media_key(a): dict(kind=a["kind"], id=a["id"])
        for a in module.get("resources", [])
        if a.get("public") is not False and a.get("kind") in ("map", "token")
    }
    plan, reason = prep_media.validate_plan(
        scene, book["archiveRefs"], set(), assets, book["handoffScope"], None, None
    )
    check(plan, reason)
    state = battle_check(plan)
    check(state == "可用", state)
    r.update(deployment=plan, projection=battle_preview(plan), battle="已验待授权", mode="战斗")
    if target["id"] not in r["scenes"]:
        r["scenes"].append(target["id"])


def apply_battle(db, owner, t, r, book, b):
    from . import prep_media

    plan = r["deployment"]
    check(b.share_grid and book, "需明确批准战斗底图和全部网格公开。")
    module = tasks.read_module(db, owner, t["spec"])
    for key in [plan["publicMap"], *(u["token"] for u in plan["units"] if u.get("token"))]:
        a = next(
            (
                a
                for a in module.get("resources", [])
                if prep_media.media_key(a) == key and a.get("public") is not False
            ),
            None,
        )
        check(a, "部署素材权限已变化。")
        book.setdefault("deploymentResources", {})[key] = dict(kind=a["kind"], id=a["id"])
    book["scenePlans"] = [x for x in book.get("scenePlans", []) if x["id"] != plan["id"]] + [plan]
    prep_media.summarize(book)
    r["battle"] = "可用"


def align(points):
    """Fit uniform scale, rotation and translation. Do not force a shear."""
    import math

    def center(values):
        return sum(values) / len(values)

    src = [complex(*a) for a, _ in points]
    dst = [complex(*b) for _, b in points]
    a = center(src)
    b = center(dst)
    den = sum(abs(x - a) ** 2 for x in src)
    check(
        den > 1e-9
        and max(abs(((x - a) * (y - a).conjugate()).imag) for x in src for y in src) > den * 0.001,
        "锚点重合或接近共线。",
    )
    scale = sum((x - a).conjugate() * (y - b) for x, y in zip(src, dst)) / den
    check(abs(scale) > 1e-7, "目标坐标无效。")
    offset = b - scale * a
    residuals = [abs(x * scale + offset - y) for x, y in zip(src, dst)]
    extent = math.sqrt(sum(abs(y - b) ** 2 for y in dst) / len(dst))

    def matrix(k, z):
        return [k.real, -k.imag, z.real, k.imag, k.real, z.imag]

    return dict(
        forward=matrix(scale, offset),
        inverse=matrix(1 / scale, -offset / scale),
        max_error=max(residuals),
        relative=max(residuals) / extent,
        consistent=max(residuals) <= extent * 0.01,
    )


def simulate(plan, steps, items):
    check(plan and not plan.issues(), "入口或路线无效。")
    p = safe_plan(plan)
    b = exploration.Board(
        p, atlas.digest(p.model_dump(mode="json")), {}, {}, {}, list(items), "coc"
    )
    trace = []
    for step in steps:
        b.check = dict(skill=step.skill, passed=step.success)
        if step.action == "move":
            res = b.move(b.here, step.target, "pc", False, step.budget)
        else:
            res = b.operate(step.action, b.here, step.target, "pc", step.success)
        b.remember()
        view = b.view()
        trace.append(
            dict(
                action=step.action,
                reason=(res or {}).get("error"),
                current=view["current"],
                known=len(view["rooms"]),
                exits=len(view["links"]),
            )
        )
    return dict(trace=trace, player=b.view(), simulated=True)
