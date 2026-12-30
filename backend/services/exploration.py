"""Keeper operations and a positive allowlist for the player map."""

import heapq
import secrets
import math
from .atlas_geometry import on, contains
from .atlas import Room, Passage, rectangle, digest

ACTIONS = [
    "attempt",
    "step",
    "aim",
    "inspect",
    "route",
    "discover",
    "unlock",
    "lock",
    "open",
    "close",
    "break",
    "move",
    "reveal",
    "hide",
    "remove",
    "place",
    "marker",
    "focus",
    "trigger",
    "light",
    "extend",
    "decorate",
]


def specification(tool):
    return tool(
        "explore_map",
        "私密地图。无图且确需探索可用空版本 extend 创建临时地点。已有图时 version 原样填。inspect 查房间，route 查可达和视线，move 移至相邻房间（含楼梯），"
        "step 区域内移动，target 填当前区域编号，label 填 x,y。aim 查对指定棋子射程和掩体，target 填棋子编号。"
        "place 放已登记人物，hide/remove 隐藏或离场。actor 为 pc 或 NPC 编号。门操作 target 填连接编号，"
        "其余填房间编号。先 discover 再 unlock/open 再 move。需检定先 attempt（label 填 discover、unlock、break 或 trigger）绑定目标，再 request_check 等待，"
        "成功才可发现密门、破门或无钥匙开锁。trigger 一次性事件，成功才结算关联效果。"
        "marker 标记，light 照明，focus 定位，extend 从当前位置增设临时地点，label 填公开名称；"
        "decorate 填木、石、草。budget 为本轮移动上限或射程，未知填 0。无关字符串填空。",
        version={"type": "string"},
        action={"type": "string", "enum": ACTIONS},
        actor={"type": "string"},
        target={"type": "string"},
        label={"type": "string"},
        budget={"type": "number"},
    )


def crosses(a, b, c, d):
    def side(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    return (
        side(a, b, c) * side(a, b, d) <= 0
        and side(c, d, a) * side(c, d, b) <= 0
        and all(
            max(min(a[i], b[i]), min(c[i], d[i])) <= min(max(a[i], b[i]), max(c[i], d[i]))
            for i in (0, 1)
        )
    )


def other(d, room):
    return d.b if d.a == room else d.a if d.b == room else None


class Board:
    def __init__(self, plan, version, private, reply, check, items, system):
        self.plan, self.version, self.private, self.reply = plan, version, private, reply
        self.check, self.items, self.system = check, items, system
        self.allies = {}
        self.state = s = private.setdefault(
            "exploration",
            dict(
                version=version,
                seen=[],
                tokens={"pc": plan.start},
                hidden=[],
                doors={},
                marks={},
                lit=[],
                fired=[],
                extra=[],
                styles={},
                passed=[],
            ),
        )
        self.rooms = {r.id: r for r in plan.rooms}
        self.links = {d.id: d for d in plan.links}
        for x in s["extra"]:
            self.add(x)
        pending = s.pop("attempt", None)
        self.pending = pending if check else None
        self.tokens = s["tokens"]
        self.positions = s.setdefault("positions", {})
        self.doors = s["doors"]
        self.focus = None
        self.changed = False
        self.used = False
        self.remember()

    def allow_material(self, room):
        self.state.setdefault("art", {})[room] = secrets.token_hex(16)

    def guard(self, reply):
        """Keep private map facts out of narration, cues and accessible labels."""
        from fastapi import HTTPException
        import json
        import unicodedata

        def norm(v):
            return "".join(ch for ch in unicodedata.normalize("NFKC", v).casefold() if ch.isalnum())

        public = norm(
            json.dumps({k: v for k, v in reply.items() if k != "exploration"}, ensure_ascii=False)
        )
        known = {self.rooms[i].name for i in self.state["seen"] if not self.rooms[i].private}
        hidden = [r.name for r in self.rooms.values() if r.private and r.name not in known]
        hidden.extend(
            self.rooms[d.b].name
            for d in self.links.values()
            if d.secret and not self.door(d)["found"] and self.rooms[d.b].name not in known
        )
        hidden.extend(
            r.clue for r in self.rooms.values() if r.clue and r.id not in self.state["fired"]
        )
        hidden.extend(
            r.reward for r in self.rooms.values() if r.reward and r.id not in self.state["fired"]
        )
        public += norm(
            " ".join(
                [
                    *self.state["marks"].values(),
                    *(t["name"] for t in reply.get("exploration", {}).get("tokens", [])),
                ]
            )
        )
        if any(len(norm(s)) >= 2 and norm(s) in public for s in hidden):
            raise HTTPException(502, "回应包含未公开的地图资料，未保存本轮。")

    def add(self, x):
        r = Room.model_validate(x["room"])
        self.rooms[r.id] = r
        self.links[x["id"]] = Passage(id=x["id"], a=x["from"], b=r.id, kind="path")

    @property
    def here(self):
        return self.tokens["pc"]

    def door(self, d):
        return self.doors.get(
            d.id,
            dict(
                found=not d.secret,
                locked=d.locked,
                opened=not d.secret
                and (d.opened or (d.kind in ("stairs", "path") and not d.locked)),
                broken=False,
            ),
        )

    def clear(self, d):
        status = self.door(d)
        return (
            not d.uncertain
            and status["found"]
            and d.kind != "wall"
            and (d.kind == "window" or status["opened"])
        )

    def walls(self,floor):
        layer=self.plan.layers.get(floor)
        return layer.walls if layer else self.plan.walls if floor==1 else []

    def lit(self, r):
        if not r.dark or r.id in self.state["lit"]:
            return True
        layer=self.plan.layers.get(r.floor)
        return any(
            math.dist(r.center(), p) <= radius and not self.blocked(p, r.center(),r.floor)
            for p, radius in (layer.lights if layer else self.plan.lights if r.floor==1 else [])
        )

    def blocked(self, a, b,floor=1):
        return any(crosses(a, b, p, q) for p, q in self.walls(floor))

    def sight(self, d):
        a, b = self.rooms[d.a], self.rooms[d.b]
        if a.floor != b.floor or not self.clear(d):
            return False
        if not self.walls(a.floor):
            return True
        if d.via:
            return not any(
                not on(d.via, p, q)
                and (crosses(a.center(), d.via, p, q) or crosses(b.center(), d.via, p, q))
                for p, q in self.walls(a.floor)
            )
        return not self.blocked(a.center(), b.center(),a.floor)

    def visible(self, actor="pc"):
        here = self.tokens[actor]
        current = self.rooms[here]
        if not self.lit(current):
            return set()
        return {here} | {
            dest
            for d in self.links.values()
            if (dest := other(d, here)) and self.lit(self.rooms[dest]) and self.sight(d)
        }

    def remember(self):
        self.state["seen"] = sorted(set(self.state["seen"]) | self.visible() | {self.here})

    def nearby(self, room):
        return [d for d in self.links.values() if other(d, room)]

    def summary(self, room=None):
        room = room or self.here
        r = self.rooms[room]
        return dict(
            version=self.version,
            location=self.here,
            outline=r.points,
            grid=self.plan.grid,
            scale=self.plan.scale,
            unit=self.plan.unit,
            coordinates={ref: self.position(ref) for ref in self.tokens},
            room=room,
            name=r.name,
            floor=r.floor,
            event=r.event if room not in self.state["fired"] else "",
            entry=r.entry,
            attempt=self.pending,
            skill=r.skill,
            eventAvailable=bool(r.event or r.clue or r.reward or r.damage)
            and room not in self.state["fired"],
            visible=sorted(self.visible()),
            tokens=self.tokens,
            exits=[
                dict(number=n + 1, id=d.id)
                for n, d in enumerate(
                    d
                    for d in self.nearby(room)
                    if not d.uncertain and d.kind != "wall" and self.door(d)["found"]
                )
            ][:32],
            links=[
                dict(
                    id=d.id,
                    to=other(d, room),
                    name=self.rooms[other(d, room)].name,
                    kind=d.kind,
                    skill=d.skill,
                    oneWayBack=d.oneWay and d.b == room,
                    uncertain=d.uncertain,
                    **self.door(d),
                )
                for d in self.nearby(room)
            ][:32],
        )

    def view(self):
        s = self.state
        visible = self.visible()
        seen = set(s["seen"])
        names = {i: ("所在区域" if self.rooms[i].private else self.rooms[i].name) for i in seen}
        rooms = []
        for i in sorted(seen):
            r = self.rooms[i]
            active = i in visible
            item = dict(
                id=i,
                name=names[i],
                floor=r.floor,
                points=r.points,
                visible=active,
                mark=s["marks"].get(i, ""),
                texture=s["styles"].get(i, r.texture),
            )
            if active:
                if i == self.here and i in s.get("art", {}) and i not in s["styles"]:
                    item["art"] = s["art"][i]
                if r.tile and i not in s["styles"]:
                    item["tile"] = r.tile
                item["furniture"] = [f.model_dump() for f in r.furniture]
            rooms.append(item)
        tokens = []
        for ref, room in self.tokens.items():
            if ref == "pc" or (
                room in visible
                and ref not in s["hidden"]
                and (
                    not self.blocked(self.position("pc"), self.position(ref), self.rooms[room].floor)
                )
            ):
                name = (
                    "我"
                    if ref == "pc"
                    else self.allies.get(ref) or self.private.get("npcs", {}).get(ref, {}).get("name", "人物")
                )
                tokens.append(
                    dict(
                        room=room,
                        at=self.positions.get(ref),
                        name=name,
                        current=self.private.get("combat", {}).get("current") == ref,
                    )
                )
        links = []
        for d in self.links.values():
            status = self.door(d)
            if d.uncertain or not status["found"] or d.kind == "wall":
                continue
            dest = other(d, self.here)
            if dest and self.here in visible:
                links.append(
                    dict(
                        id=d.id,
                        kind=d.kind,
                        a=self.here,
                        b=dest if dest in seen else None,
                        name=names.get(dest, ""),
                        opened=status["opened"],
                        locked=status["locked"],
                        via=d.via,
                        canMove=self.walk(d, self.here),
                    )
                )
            elif d.a in seen and d.b in seen and d.id in s["passed"]:
                links.append(dict(id=d.id, kind=d.kind, a=d.a, b=d.b, name="", canMove=False))

        # User-authored identifiers may contain keeper labels.
        def opaque(ref):
            return digest([self.version, ref])[:16]

        for item in rooms:
            item["id"] = opaque(item["id"])
        for link in links:
            for key in ("id", "a", "b"):
                if link[key]:
                    link[key] = opaque(link[key])
        for token in tokens:
            token["room"] = opaque(token["room"])
        return dict(
            current=opaque(self.here),
            focus=opaque(self.focus if self.focus in seen else self.here),
            rooms=rooms,
            links=links,
            tokens=tokens,
            grid=self.plan.grid,
            scale=self.plan.scale,
            unit=self.plan.unit,
        )

    def walk(self, d, start):
        if not self.clear(d) or (d.oneWay and d.b == start) or d.kind == "window":
            return False
        return d.kind == "stairs" or self.sight(d)

    def cost(self, d):
        if d.cost is not None:
            return d.cost
        if not self.plan.scale or d.kind == "stairs":
            return None
        a, b = self.rooms[d.a].center(), self.rooms[d.b].center()
        return self.distance(a, b)

    def distance(self, a, b):
        if not self.plan.scale:
            return None
        x, y = abs(a[0] - b[0]), abs(a[1] - b[1])
        dist = math.dist(a, b)
        if self.plan.grid == "square" and self.system == "dnd":
            dist = max(x, y)
        if self.plan.grid == "hex":
            dist = (x + y + abs(a[0] - b[0] + a[1] - b[1])) / 2
        return round(dist * self.plan.scale, 3)

    def route(self, start, end, budget):
        queue = [(0, start, [start])]
        reached = {}
        while queue:
            cost, room, path = heapq.heappop(queue)
            if room in reached:
                continue
            reached[room] = (cost, path)
            for d in self.nearby(room):
                if not self.walk(d, room):
                    continue
                target = other(d, room)
                delta = self.cost(d)
                if delta is not None and target not in reached:
                    heapq.heappush(queue, (cost + delta, target, path + [target]))
        cost, path = reached.get(end, (None, []))
        rays = [d for d in self.nearby(start) if other(d, start) == end and self.sight(d)]
        sight = (start == end or bool(rays)) and self.lit(self.rooms[end])
        distance = self.cost(rays[0]) if rays else None
        return dict(
            cost=cost,
            path=path,
            unit=self.plan.unit if cost is not None else None,
            reachable=[i for i, (c, _) in reached.items() if c <= budget],
            sight=sight,
            cover="full"
            if not sight
            else "partial"
            if any(d.kind == "window" for d in rays)
            else "none",
            inRange=None if not budget or distance is None else distance <= budget and sight,
        )

    def act(self, action, version, actor, target, label, budget):
        if (
            version != self.version
            or not all(isinstance(x, str) for x in [action, actor, target, label])
            or action not in ACTIONS
            or len(label) > 80
            or type(budget) not in (int, float)
            or not 0 <= budget <= 100000
        ):
            return {"error": "地图版本或参数不匹配"}
        if actor in self.allies and action not in ("route", "aim", "move", "step", "inspect"):
            return {"error": "队友只能查看路线、视野和移动。"}
        if actor != "pc" and actor not in self.allies and actor not in self.private.get("npcs", {}):
            return {"error": "未登记的行动者"}
        if action == "inspect":
            return (
                self.summary(target)
                if not target or target in self.rooms
                else {"error": "未知地点"}
            )
        start = self.tokens.get(actor)
        if action == "route" and start and target in self.rooms:
            return self.route(start, target, budget)
        if action == "aim" and start and target in self.tokens:
            return self.aim(actor, target, budget)
        if s_pending := self.state.get("attempt"):
            return {"error": "请先发起检定", "attempt": s_pending}
        if self.check and not self.check["passed"]:
            return {"error": "检定未通过，地图保持不变"}
        s = self.state
        if action == "attempt":
            return self.attempt(actor, start, target, label)
        success = self.check and self.check["passed"] and not self.used
        if (
            self.pending
            and not self.used
            and (self.pending["action"] != action or self.pending["target"] != target)
        ):
            return {"error": "与待决地图行动不符"}
        combat = self.private.get("combat")
        if action == "step":
            return self.step(actor, start, target, label, budget)
        if action in ("discover", "unlock", "open", "close", "lock", "break"):
            error = self.operate(action, start, target, actor, success)
            if error:
                return error
        elif action == "extend":
            if not label or actor != "pc" or len(s["extra"]) >= 32:
                return {"error": "请核对临时地点"}
            old = next(
                (x for x in s["extra"] if x["from"] == start and x["room"]["name"] == label), None
            )
            if old:
                return self.summary(old["room"]["id"])
            key = digest([start, label])[:12]
            r = self.rooms[start]
            x = max(p[0] for room in self.rooms.values() for p in room.points) + 3
            if x > 9990:
                return {"error": "空间不足"}
            room = Room(
                id="t" + key,
                name=label,
                floor=r.floor,
                points=rectangle(x, min(9995, r.center()[1])),
                inferred=True,
            )
            extra = {"from": start, "id": "e" + key, "room": room.model_dump()}
            self.allow_material(room.id)
            s["extra"].append(extra)
            self.add(extra)
        elif action in ("hide", "remove") and actor != "pc" and start:
            if action == "remove":
                del self.tokens[actor]
                self.positions.pop(actor, None)
            elif actor not in s["hidden"]:
                s["hidden"].append(actor)
        elif target not in self.rooms:
            return {"error": "未知地点"}
        elif action == "place" and actor != "pc" and (not start or start == target):
            self.tokens[actor] = target
            if actor in s["hidden"]:
                s["hidden"].remove(actor)
        elif action == "move" and start:
            error = self.move(start, target, actor, combat, budget)
            if error:
                return error
        elif action == "light" and target == start:
            if target not in s["lit"]:
                s["lit"].append(target)
        elif action == "reveal" and target in self.visible():
            self.remember()
        elif action == "focus" and target in s["seen"]:
            self.focus = target
        elif action == "marker" and target in self.visible():
            s["marks"][target] = label
        elif action == "trigger" and target == self.here and actor == "pc":
            error = self.trigger(target)
            if error:
                return error
        elif action == "decorate" and label in ("木", "石", "草"):
            s["styles"][target] = {
                "木": ["#725439", "#977152"],
                "石": ["#62666b", "#45494f"],
                "草": ["#354c39", "#6a804a"],
            }[label]
        else:
            return {"error": "不允许该操作"}
        self.changed = True
        self.remember()
        return self.summary()

    def attempt(self, actor, start, target, label):
        s = self.state
        if actor != "pc" or self.changed or self.check:
            return {"error": "请在行动开始时指定检定目标"}
        if label == "trigger" and target == start:
            skill = self.rooms[target].skill
        elif (
            label in ("unlock", "discover", "break")
            and target in self.links
            and other(self.links[target], start)
        ):
            skill = self.links[target].skill
        else:
            return {"error": "检定对象无效"}
        s["attempt"] = dict(action=label, target=target, skill=skill)
        return s["attempt"]

    def operate(self, action, start, target, actor, success):
        d = self.links.get(target)
        if (
            not d
            or not other(d, start)
            or d.uncertain
            or d.kind in ("wall", "window")
            or (actor != "pc" and not self.door(d)["found"])
        ):
            return {"error": "连接不可操作"}
        status = self.door(d)
        if not status["found"] and action != "discover":
            return {"error": "尚未发现"}
        if (action == "discover" and status["found"]) or (
            action == "unlock" and not status["locked"]
        ):
            return {"error": "该操作已经完成"}
        if (
            action == "discover"
            or action == "break"
            or (action == "unlock" and not (d.key and d.key in self.items))
        ):
            if not success or actor != "pc" or (d.skill and d.skill != self.check.get("skill")):
                return {"error": "需要对应的成功检定或钥匙"}
            if self.check.get("requestId") and not self.pending:
                return {"error": "需要成功检定或对应钥匙"}
            self.used = True
        if (
            (action == "open" and status["locked"])
            or (action == "lock" and status["opened"])
            or status["broken"]
        ):
            return {"error": "门锁状态冲突"}
        status.update(
            {
                "discover": {"found": True},
                "open": {"opened": True},
                "close": {"opened": False},
                "unlock": {"locked": False},
                "lock": {"locked": True},
                "break": {"opened": True, "locked": False, "broken": True},
            }[action]
        )
        self.doors[target] = status

    def move(self, start, target, actor, combat, budget):
        s = self.state
        d = next(
            (d for d in self.nearby(start) if other(d, start) == target and self.walk(d, start)),
            None,
        )
        if not d:
            return {"error": "未连通或不能通过"}
        error = self.spend(actor, combat, budget, self.cost(d))
        if error:
            return error
        self.positions.pop(actor, None)
        self.tokens[actor] = target
        if actor == "pc" and d.id not in s["passed"]:
            s["passed"].append(d.id)

    def position(self, ref):
        return self.positions.get(ref, self.rooms[self.tokens[ref]].center())

    def aim(self, actor, target, budget):
        a, b = self.tokens[actor], self.tokens[target]
        ray = self.route(a, b, budget)
        start, end = self.position(actor), self.position(target)
        distance = self.distance(start, end) if self.rooms[a].floor == self.rooms[b].floor else None
        sight = ray["sight"] and not self.blocked(start,end,self.rooms[a].floor)
        return dict(
            distance=distance,
            sight=sight,
            cover=ray["cover"] if sight else "full",
            inRange=None if distance is None or not budget else sight and distance <= budget,
        )

    def step(self, actor, start, target, label, budget):
        if start != target or not start:
            return {"error": "请先通过区域连接"}
        try:
            x, y = map(float, label.split(","))
        except ValueError:
            return {"error": "请填写坐标 x,y"}
        dest = (x, y)
        r = self.rooms[start]
        origin = self.position(actor)
        if not all(math.isfinite(n) for n in dest) or not contains(r.points, dest):
            return {"error": "位置在区域外"}
        path, cost = local_path(r, self.walls(r.floor), self.plan.grid, origin, dest, self.distance)
        if not path:
            return {"error": "未找到安全路径，请核对障碍或分段移动"}
        error = self.spend(actor, self.private.get("combat"), budget, cost)
        if error:
            return error
        self.positions[actor] = dest
        self.changed = True
        self.remember()
        return dict(self.summary(), path=path, cost=cost)

    def spend(self, actor, combat, budget, cost):
        s = self.state
        if combat:
            if combat["current"] != actor:
                return {"error": "未轮到该角色"}
            key = str((combat["id"], combat["round"], actor))
            spent = s.setdefault("spent", {}).get(key, 0)
            if cost is not None and spent + cost > budget:
                return {"error": "移动力不足"}
            s["spent"][key] = spent + (cost or 0)
        elif budget and (cost or 0) > budget:
            return {"error": "移动力不足"}

    def trigger(self, target):
        s = self.state
        r = self.rooms[target]
        if (
            target in s["fired"]
            or not (r.event or r.clue or r.reward or r.damage)
            or not (self.check and self.check["passed"])
            or (r.skill and r.skill != self.check.get("skill"))
            or (self.check.get("requestId") and not self.pending)
        ):
            return {"error": "事件已处理、未配置或缺少成功检定"}
        if r.reward and (
            any(
                op["item"] == r.reward
                for k in ("inventory", "transfers")
                for op in self.reply.get(k, [])
            )
            or r.reward in self.private.get("prepClaimed", [])
        ):
            return {"error": "奖励已处理或与本轮物品操作冲突"}
        hp = getattr(self, "stats", {}).get("HP")
        if r.damage and (type(hp) is not int or "HP" in self.reply.get("resources", {})):
            return {"error": "请核对当前 HP"}
        self.used = True
        s["fired"].append(target)
        if r.reward:
            self.private.setdefault("prepClaimed", []).append(r.reward)
            self.reply.setdefault("inventory", []).append(dict(action="add", item=r.reward))
        if r.damage:
            self.reply.setdefault("resources", {})["HP"] = dict(
                before=hp, after=max(0, hp - r.damage)
            )
        if r.clue:
            self.reply["clues"].append(dict(name="调查发现", text=r.clue))


def local_path(room, walls, grid, start, end, measure):
    """Bounded A* on cell centres. A diagonal cannot squeeze past a blocked corner."""
    start = tuple(start)
    if start == end:
        return [start], 0
    outline = room.points
    edges = list(zip(outline, outline[1:] + outline[:1]))
    if walls:
        xs, ys = zip(*outline)
        left, right, top, bottom = min(xs), max(xs), min(ys), max(ys)
        edges.extend(
            (u, v)
            for u, v in walls
            if min(u[0], v[0]) <= right
            and max(u[0], v[0]) >= left
            and min(u[1], v[1]) <= bottom
            and max(u[1], v[1]) >= top
        )

    def clear(a, b):
        return not any(crosses(a, b, p, q) for p, q in edges)

    if not contains(outline, start):
        return None, None
    if grid == "free":
        return ([start, end], measure(start, end)) if clear(start, end) else (None, None)
    directions = [(-1, 0), (1, 0), (0, 1), (0, -1), (1, -1), (-1, 1)]
    if grid == "square":
        directions.extend([(1, 1), (-1, -1)])

    def traversable(a, b):
        if not clear(a, b):
            return False
        if grid != "square" or a[0] == b[0] or a[1] == b[1]:
            return True
        return all(clear(a, c) and clear(c, b) for c in ((a[0], b[1]), (b[0], a[1])))

    def metric(a, b):
        cost = measure(a, b)
        return cost if cost is not None else math.dist(a, b)

    best = {start: 0}
    previous = {}
    queue = [(0, 0, start)]
    limit = min(4096, max(64, 300000 // len(edges)))
    while queue and len(best) <= limit:
        _, cost, current = heapq.heappop(queue)
        if cost != best[current]:
            continue
        if current == end:
            path = [end]
            while path[-1] != start:
                path.append(previous[path[-1]])
            return path[::-1], round(cost, 3) if measure(start, end) is not None else None
        x, y = current
        choices = [(x + dx, y + dy) for dx, dy in directions]
        if max(abs(x - end[0]), abs(y - end[1])) <= 1 and (
            grid != "hex" or abs(x + y - end[0] - end[1]) <= 1
        ):
            choices.append(end)
        for dest in choices:
            price = cost + metric(current, dest)
            if price >= best.get(dest, math.inf) or not traversable(current, dest):
                continue
            previous[dest] = current
            best[dest] = price
            heapq.heappush(queue, (price + metric(dest, end), price, dest))
    return None, None
