"""Immutable, owner-scoped exploration plans. Never serialize a Plan into a player reply."""

import hashlib
import json
from . import atlas_geometry as geometry
import re
from typing import Annotated, Literal

from pydantic import BaseModel, Field, ConfigDict, model_validator

Label = Annotated[str, Field(min_length=1, max_length=100)]
Number = Annotated[float, Field(ge=-10000, le=10000, allow_inf_nan=False)]
Point = tuple[Number, Number]


class Furniture(BaseModel):
    name: Label
    at: Point
    locked: bool = False


class Room(BaseModel):
    id: Label
    name: Label
    floor: int = Field(ge=-99, le=999, default=1)
    points: list[Point] = Field(min_length=3, max_length=64)
    entry: str = ""
    source: str = Field(default="", max_length=500)
    inferred: bool = False
    required: bool = False
    dark: bool = False
    private: bool = False
    event: str = Field(default="", max_length=200)
    reward: str = Field(default="", max_length=80)
    damage: int = Field(default=0, ge=0, le=100)
    skill: str = Field(default="", max_length=64)
    clue: str = Field(default="", max_length=120)
    furniture: list[Furniture] = Field(default_factory=list, max_length=32)
    tile: str = Field(default="", max_length=30000, pattern=r"^[a-zA-Z0-9+/=]*$")
    texture: list[Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]] = Field(
        default_factory=list, max_length=8
    )

    def center(self):
        return tuple(sum(axis) / len(axis) for axis in zip(*self.points))

    @model_validator(mode="after")
    def area(self):
        if (
            abs(
                sum(
                    x * v - y * u
                    for (x, y), (u, v) in zip(self.points, self.points[1:] + self.points[:1])
                )
            )
            < 0.001
        ):
            raise ValueError("区域面积为零")
        return self


class Passage(BaseModel):
    id: Label
    a: Label
    b: Label
    kind: Literal["door", "stairs", "window", "path", "wall"] = "door"
    locked: bool = False
    opened: bool = False
    secret: bool = False
    oneWay: bool = False
    uncertain: bool = False
    key: str = Field(default="", max_length=80)
    source: str = Field(default="", max_length=240)
    skill: str = Field(default="", max_length=64)
    cost: float | None = Field(default=None, gt=0, le=10000)
    via: Point | None = None


class Layer(BaseModel):
    walls:list[tuple[Point,Point]]=Field(default_factory=list,max_length=6000)
    lights:list[tuple[Point,float]]=Field(default_factory=list,max_length=500)

class Plan(BaseModel):
    layers:dict[int,Layer]=Field(default_factory=dict,max_length=160)
    model_config = ConfigDict(allow_inf_nan=False)
    start: Label
    rooms: list[Room] = Field(min_length=1, max_length=160)
    links: list[Passage] = Field(default_factory=list, max_length=400)
    grid: Literal["free", "square", "hex"] = "free"
    scale: float | None = Field(default=None, gt=0, le=1000)
    unit: Literal["m", "ft"] = "m"
    offset: Point = (0, 0)
    pixels: float = Field(default=1, gt=0, le=100000)
    sourceId: str = Field(default="", max_length=128)
    portals: list[tuple[Point, Point, bool]] = Field(default_factory=list, max_length=1000)
    walls: list[tuple[Point, Point]] = Field(default_factory=list, max_length=6000)
    lights: list[tuple[Point, float]] = Field(default_factory=list, max_length=500)
    notes: list[str] = Field(default_factory=list, max_length=400)
    analyzed: bool = False
    fingerprint: str = ""

    def issues(self):
        places = {r.id: r for r in self.rooms}
        if (
            self.start not in places
            or len(places) != len(self.rooms)
            or len({d.id for d in self.links}) != len(self.links)
        ):
            return ["入口或编号无效"]
        seen = {self.start}
        for d in self.links:
            if d.a not in places or d.b not in places or d.a == d.b:
                return ["悬空连接 " + d.id]
            if (places[d.a].floor != places[d.b].floor) != (d.kind == "stairs"):
                return ["楼层与楼梯不匹配 " + d.id]
            if d.locked and d.opened:
                return ["已锁的门不能打开 " + d.id]
        while True:
            count = len(seen)
            for d in self.links:
                if d.uncertain or d.kind in ("wall", "window"):
                    continue
                if d.a in seen:
                    seen.add(d.b)
                if not d.oneWay and d.b in seen:
                    seen.add(d.a)
            if count == len(seen):
                break
        return ["必经区域不可达 " + r.name for r in self.rooms if r.required and r.id not in seen]


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def save(db, owner, module, plan):
    body = plan.model_dump(mode="json")
    version = digest(body)
    db.execute("""CREATE TABLE IF NOT EXISTS exploration_plans(
        owner TEXT,module TEXT,version TEXT,body TEXT,PRIMARY KEY(owner,module,version))""")
    db.execute(
        "INSERT OR IGNORE INTO exploration_plans VALUES(?,?,?,?)",
        (owner, module, version, json.dumps(body, ensure_ascii=False)),
    )
    return version


def load(db, owner, module, version):
    if (
        not isinstance(version, str)
        or not version
        or not db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='exploration_plans'"
        ).fetchone()
    ):
        return None
    row = db.execute(
        "SELECT body FROM exploration_plans WHERE owner=? AND module=? AND version=?",
        (owner, module, version),
    ).fetchone()
    if not row:
        return None
    if digest(json.loads(row[0])) != version:
        return None
    return Plan.model_validate_json(row[0])


def rectangle(x, y, w=6, h=4):
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]


def floor_of(text):
    match = re.search(r"(地下室|地下[一二三四五六七八九\d]+层|[一二三四五六七八九\d]+[楼层])", text)
    if not match:
        return 1
    name = match[0]
    n = re.search(r"\d+|[一二三四五六七八九]", name)
    value = 1 if not n else int(n[0][:3]) if n[0].isdigit() else "〇一二三四五六七八九".index(n[0])
    return (-1 if "地下" in name else 1) * value


def build(module, meta=None, vision=None):
    """Unconfirmed adjacency stays private. Do not treat narrative order as a route."""
    rooms, links, notes = [], [], []
    entries = [e for e in module.get("entries", []) if isinstance(e, dict)]
    source = "\n".join(
        [
            str(module.get("source") or "")[:300000],
            *(
                str(x.get("text", ""))[:200000]
                for x in module.get("documents") or []
                if isinstance(x, dict)
            ),
            *(str(e.get("name", "")) + " " + str(e.get("text", "")) for e in entries),
        ]
    )[:800000]

    def add(name, level, quote, entry=None, points=None):
        if not name or len(rooms) >= 120:
            return
        e = entry or {}
        index = len(rooms)
        dims = re.search(r"(\d{1,3})\s*[米m]?\s*[×xX*]\s*(\d{1,3})\s*[米m]", quote)
        w, h = (max(1, int(v)) for v in dims.groups()) if dims else (6, 4)
        x = (
            sum(
                max(p[0] for p in r.points) - min(p[0] for p in r.points) + 3
                for r in rooms[-(index % 5) :]
            )
            if index % 5
            else 0
        )
        y = (
            max(p[1] for r in rooms for p in r.points) + 3
            if index and index % 5 == 0
            else rooms[-1].points[0][1]
            if index
            else 0
        )
        rooms.append(
            Room(
                id="r" + digest([e.get("id") or name, level])[:12],
                name=name[:100],
                floor=level,
                points=points or rectangle(x, y, w, h),
                source=quote[:500],
                entry=str(e.get("id", "")),
                inferred=not points,
                private=bool(e.get("secret")),
                dark="漆黑" in quote,
                required="必经" in quote,
            )
        )

    for e in entries:
        if e.get("kind") not in ("地点", "房间", "区域") or not e.get("name"):
            continue
        name = str(e["name"])
        quote = name + " " + str(e.get("text", ""))
        level = floor_of(quote[:40])
        existing = next((r for r in rooms if r.name == name and r.floor == level), None)
        if (
            existing
            and not re.search("另一|不同|同名", quote)
            and not (e.get("id") and existing.entry and e["id"] != existing.entry)
        ):
            existing.source = (existing.source + " / " + quote)[:500]
            existing.private |= bool(e.get("secret"))
        else:
            add(name, level, quote, e)
    sentences = re.split(r"[。；\n！？]", source)
    text_rooms(sentences, rooms, add)
    data = (meta or {}).get("data") or {}
    walls = [
        ((p["x"], p["y"]), (q["x"], q["y"]))
        for layer in ("line_of_sight", "objects_line_of_sight")
        for line in data.get(layer) or []
        for p, q in zip(line, line[1:])
    ]
    lights = [
        ((p["position"]["x"], p["position"]["y"]), p["range"])
        for p in data.get("lights") or []
        if p.get("intensity", 1) > 0
    ]
    px = data.get("pixels_per_grid") or (meta or {}).get("grid", {}).get("cell_px") or 1
    offset = data.get("grid_offset") or {}
    ox, oy = offset.get("x", 0), offset.get("y", 0)
    matched = set()
    for item in (vision or [])[:60]:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            continue
        try:
            x, y, w, h = [float(v) for v in item["box"]]
            if not (0 <= x < x + w <= 1 and 0 <= y < y + h <= 1):
                continue
            width, height = ((meta or {}).get("pixel_" + k) or 100 for k in ("width", "height"))
            points = rectangle(
                (x * width - ox) / px, (y * height - oy) / px, w * width / px, h * height / px
            )
            matches = [r for r in rooms if r.name == item["name"]]
            if len(matches) == 1:
                matches[0].points = points
                matched.add(matches[0].id)
            elif not matches:
                add(item["name"], 1, "图像推定，待核对", {"secret": True}, points)
            notes.append(
                "图像待核对 " + item["name"][:60] + " " + str(item.get("legend", ""))[:120]
            )
        except (KeyError, TypeError, ValueError):
            continue
    for polygon in geometry.faces(data):
        matches = [
            r
            for r in rooms
            if r.floor == 1 and r.id in matched and geometry.contains(polygon, r.center())
        ]
        if len(matches) == 1:
            matches[0].points = polygon
            matches[0].inferred = False
        elif not matches and len(rooms) < 120:
            # Without a verified label, never attach a story room by guesswork.
            idx = len(rooms)
            add(
                "区域 " + str(idx + 1),
                1,
                "VTT 墙线，名称待核对",
                {"id": "face" + digest(polygon)[:12], "secret": idx > 0},
                polygon,
            )
    if (not meta and len(rooms) == 1 and not rooms[0].entry
            and not re.search("相邻|通往|连通|楼梯|入口|房间|战斗区域|探索|调查地点", rooms[0].source)):
        return None
    if (
        len(rooms) == 1
        and not meta
        and not re.search("探索|地下室|楼梯|大厅|书房|地牢|战斗区域|暗门|通往|调查地点", source)
    ):
        return None
    if not rooms:
        if not meta and not re.search("探索|调查地点|战斗区域|地牢", source):
            return None
        scene = next((e for e in entries if e.get("kind") == "场景" and not e.get("secret")), {})
        add(scene.get("name") or "入口", 1, "推定入口", scene)
    start = next(
        (r for r in rooms if not r.private and r.name in ("大厅", "门厅", "入口", "玄关")),
        next((r for r in rooms if not r.private), None),
    )
    if not start:
        if len(rooms) >= 120:
            return None
        add("入口", 1, "推定入口")
        start = rooms[-1]
    connect_rooms(rooms, links, notes, sentences, data)
    return Plan(
        start=start.id,
        rooms=rooms,
        links=links,
        portals=[
            (geometry.xy(d["bounds"][0]), geometry.xy(d["bounds"][1]), bool(d.get("closed", True)))
            for d in data.get("portals") or []
            if len(d.get("bounds", [])) == 2
        ][:1000],
        walls=walls[:6000],
        lights=lights[:500],
        pixels=px,
        offset=(ox, oy),
        grid="square" if data else "free",
        notes=notes,
        sourceId=(meta or {}).get("map_id", ""),
    )


def text_rooms(sentences, rooms, add):
    for sentence in sentences:
        if not re.search(
            "门|相邻|通往|连通|楼梯|入口|房间|一楼|二楼|地下|大厅|战斗|探索", sentence
        ):
            continue
        for match in re.finditer(
            r"地下室|大厅|门厅|玄关|客厅|厨房|卧室|书房|储藏室|储物间|餐厅|走廊|阁楼|地窖|庭院|侧院|花园|密室|浴室|阳台|车库|仓库|楼梯间|卧房|图书馆|教堂|酒窖|[A-Z]\d{1,3}号?房",
            sentence,
        ):
            name = match[0]
            prefix = sentence[max(0, match.start() - 5) : match.start()]
            explicit = re.search(
                r"(地下[一二三四五六七八九\d]+层|[一二三四五六七八九\d]+[楼层])(?:的)?$", prefix
            )
            level = floor_of((explicit[0] if explicit else "") + name)
            if any(name in r.name and (not explicit or level == r.floor) for r in rooms):
                continue
            add(name, level, sentence)


def connect_rooms(rooms, links, notes, sentences, data):
    for sentence in sentences:
        if not re.search("相邻|通往|通向|连通|连接|门|楼梯|前往|进入|窗|相通|隔墙|不通", sentence):
            continue
        found = sorted(
            (r for r in rooms if r.name in sentence), key=lambda r: sentence.index(r.name)
        )
        if len(found) != 2 or found[0].name == found[1].name:
            if len(found) > 2 and len(notes) < 100:
                notes.append("多处关系待核对 " + sentence[:100])
            continue
        a, b = found
        kind = (
            "stairs"
            if a.floor != b.floor
            else "window"
            if "窗" in sentence
            else "wall"
            if "隔墙" in sentence
            else "path"
            if "通道" in sentence
            else "door"
        )
        uncertain = bool(
            re.search("可能|疑似|不通|封死|不确定|传闻|无法|没有|不相", sentence)
            or (kind == "stairs" and not re.search("楼梯|台阶|下楼|上楼", sentence))
        )
        old = next((d for d in links if {d.a, d.b} == {a.id, b.id}), None)
        locked = bool(re.search("(?<!未)上锁|锁住|锁着|反锁", sentence))
        secret = bool(re.search("暗门|秘密|隐藏|密门|暗道", sentence))
        if old:
            old.uncertain |= (
                uncertain
                or old.kind != kind
                or (old.locked and "未上锁" in sentence)
                or (locked and "未上锁" in old.source)
            )
            old.locked |= locked
            old.secret |= secret
            old.source = (old.source + " / " + sentence)[:240]
        elif len(links) < 360:
            links.append(
                Passage(
                    id="d" + digest([a.id, b.id])[:12],
                    a=a.id,
                    b=b.id,
                    kind=kind,
                    locked=locked,
                    secret=secret,
                    oneWay="单向" in sentence,
                    uncertain=uncertain,
                    source=sentence[:240],
                )
            )
    for portal in data.get("portals") or []:
        bounds = portal.get("bounds", [])
        if len(bounds) != 2:
            continue
        mid = geometry.midpoint(portal)
        near = geometry.adjacent(rooms, portal)
        d = next(
            (
                d
                for d in links
                if len(near) == 2 and {d.a, d.b} == {r.id for r in near} and not d.via
            ),
            None,
        )
        if len(near) == 2 and not d and len(links) < 390:
            a, b = near
            d = Passage(
                id="v" + digest([mid, a.id, b.id])[:12],
                a=a.id,
                b=b.id,
                via=mid,
                kind="door" if portal.get("closed", True) else "window",
                source="VTT",
                uncertain=any(r.inferred for r in near),
            )
            links.append(d)
        if d:
            d.via = mid
            if not portal.get("closed", True):
                if d.kind != "window" and d.source != "VTT":
                    d.uncertain = True
                d.kind = "window"
            d.opened = False
        elif len(notes) < 350:
            notes.append(f"待核对门窗 {mid}")
    for d in links:
        if d.uncertain and len(notes) < 390:
            notes.append("路线待核对 " + d.source)


def from_chapters(parts, text):
    """Merge evidence across pages. Keep contradictions private and routes closed."""
    rooms = {}
    links = {}
    notes = []
    entrance = None
    for seg, chapter in parts:
        for site in chapter.sites:
            key = (site.name, site.floor, site.site_id) if site.site_id else (site.name,site.floor)
            source = f"{seg['page']} · {site.quote}"
            if key in rooms:
                r = rooms[key]
                r.private |= site.secret
                r.dark |= site.dark
                r.required |= site.required
                if site.width and site.width != r.points[1][0] - r.points[0][0]:
                    notes.append("尺寸待核对 " + source)
                r.source = (r.source + " / " + source)[:500]
                continue
            if len(rooms) >= 120:
                break
            floor = [r for r in rooms.values() if r.floor == site.floor]
            x = max((p[0] for r in floor for p in r.points), default=-3) + 3
            if x > 9800:
                continue
            r = Room(
                id="r" + digest(key)[:12],
                name=site.name,
                floor=site.floor,
                source=source[:500],
                points=rectangle(x, 0, site.width or 6, site.depth or 4),
                private=site.secret,
                required=site.required,
                dark=site.dark,
                inferred=not (site.width and site.depth),
            )
            rooms[key] = r
            if site.entrance and not site.secret and entrance is None:
                entrance = r.id
    if not rooms:
        return build({"source": text})
    for seg, chapter in parts:
        for route in chapter.routes:
            def candidates(name,identifier,floor_number):
                return [r for key,r in rooms.items() if r.name==name and (floor_number is None or r.floor==floor_number) and (not identifier or len(key)>2 and key[2]==identifier)]
            a=candidates(route.origin,route.origin_id,route.origin_floor)
            b=candidates(route.destination,route.destination_id,route.destination_floor)
            if len(a) != 1 or len(b) != 1 or a == b:
                notes.append("端点待核对 " + route.quote)
                continue
            u, v = a[0], b[0]
            if (u.floor != v.floor) != (route.kind == "stairs"):
                notes.append("楼梯待核对 " + route.quote)
                continue
            key = tuple(sorted((u.id, v.id))) + ((route.passage_id,) if route.passage_id else ())
            if key in links:
                d = links[key]
                if (
                    route.locked != d.locked
                    or route.kind != d.kind
                    or route.one_way != d.oneWay
                    or (d.oneWay and u.id != d.a)
                    or route.uncertain
                ):
                    d.uncertain = True
                    notes.append("路线冲突 " + route.quote)
                d.secret |= route.secret
                continue
            if len(links) < 360:
                links[key] = Passage(
                    id="d" + digest(key)[:12],
                    a=u.id,
                    b=v.id,
                    kind=route.kind,
                    secret=route.secret,
                    locked=route.locked,
                    oneWay=route.one_way,
                    uncertain=route.uncertain,
                    source=f"{seg['page']} · {route.quote}"[:240],
                )
    start = entrance or next((r.id for r in rooms.values() if not r.private), None)
    if not start:
        return None
    return Plan(
        start=start, rooms=list(rooms.values()), links=list(links.values()), notes=notes[:400]
    )


def pin(db, owner, game, version=None):
    """Pin at session creation; forks also inherit when rewinding to before turn one."""
    db.execute("""CREATE TABLE IF NOT EXISTS exploration_pins(
        owner TEXT,branch TEXT,module TEXT,version TEXT,PRIMARY KEY(owner,branch))""")
    key = (owner, game["id"], game["moduleId"])
    if db.execute(
        "SELECT 1 FROM exploration_pins WHERE owner=? AND branch=? AND module=?", key
    ).fetchone():
        return
    parent = game.get("parentId")
    if isinstance(parent, str):
        row = db.execute(
            "SELECT version FROM exploration_pins WHERE owner=? AND branch=? AND module=?",
            (owner, parent, key[2]),
        ).fetchone()
        if row:
            version = row[0]
    if not version:
        row = db.execute(
            "SELECT json_extract(body,'$.mapVersion') FROM library WHERE owner=? AND kind='modules' AND id=?",
            (owner, key[2]),
        ).fetchone()
        version = row[0] if row else None
    if isinstance(version, str) and load(db, owner, key[2], version):
        db.execute("INSERT OR REPLACE INTO exploration_pins VALUES (?,?,?,?)", (*key, version))


def pinned(db, owner, game):
    if not db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='exploration_pins'"
    ).fetchone():
        return None
    row = db.execute(
        "SELECT version FROM exploration_pins WHERE owner=? AND branch=? AND module=?",
        (owner, game["id"], game["moduleId"]),
    ).fetchone()
    return row[0] if row else None
