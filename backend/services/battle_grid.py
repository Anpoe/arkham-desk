"""Square grid in authored VTT coordinates. Only explicitly published geometry is used."""

from heapq import heappop, heappush
from math import ceil, floor, hypot
from .desk_protocol import BattleGrid
from .exploration import crosses


def grid(plan, image):
    raw = plan.get("grid")
    if not raw:
        return None
    g = BattleGrid.model_validate(raw).model_dump()
    if g.pop("source") != "map:" + image:
        raise ValueError("底图已改变，请重新校准")
    return g


class Field:
    def __init__(self, g):
        self.g = g
        self.cols = ceil(g["w"] + g["ox"])
        self.rows = ceil(g["h"] + g["oy"])
        self.rough = set(g["rough"])
        self.blocked = set(g["blocked"])
        self.walls = [(w[:2], w[2:]) for w in g["walls"]]
        self.edges = {}
        self.nearby = {}
        for c, d in self.walls:
            # Index edge bounds for the many adjacent-cell queries during pathfinding.
            for x in range(
                max(0, floor(min(c[0], d[0]) / 8)),
                min(self.cols // 8, floor(max(c[0], d[0]) / 8)) + 1,
            ):
                for y in range(
                    max(0, floor(min(c[1], d[1]) / 8)),
                    min(self.rows // 8, floor(max(c[1], d[1]) / 8)) + 1,
                ):
                    self.nearby.setdefault((x, y), []).append((c, d))

    def point(self, unit):
        return tuple(
            min(self.g[d] + self.g[o] - 1e-8, self.g[o] + self.g[d] * unit[k] / 100)
            for k, d, o in (("x", "w", "ox"), ("y", "h", "oy"))
        )

    def cell(self, unit):
        x, y = self.point(unit)
        return floor(y) * self.cols + floor(x)

    def center(self, i):
        return tuple(
            (max(n, self.g[o]) + min(n + 1, self.g[d] + self.g[o])) / 2
            for n, d, o in ((i % self.cols, "w", "ox"), (i // self.cols, "h", "oy"))
        )

    def position(self, i):
        x, y = self.center(i)
        return dict(
            x=(x - self.g["ox"]) * 100 / self.g["w"], y=(y - self.g["oy"]) * 100 / self.g["h"]
        )

    def line(self, a, b):
        return not any(crosses(a, b, c, d) for c, d in self.walls)

    def clear(self, i, j):
        if i in self.blocked or j in self.blocked:
            return False
        edge = min(i, j), max(i, j)
        if edge not in self.edges:
            a, b = self.center(i), self.center(j)
            cells = {(int(x // 8), int(y // 8)) for x in (a[0], b[0]) for y in (a[1], b[1])}
            self.edges[edge] = not any(
                crosses(a, b, c, d) for cell in cells for c, d in self.nearby.get(cell, ())
            )
        return self.edges[edge]

    def route(self, unit, dest, occupied):
        src, end = self.cell(unit), self.cell(dest)
        if src == end or end in occupied:
            return None
        queue, costs, previous = [(0, src)], {src: 0}, {}
        while queue:
            cost, i = heappop(queue)
            if cost != costs[i]:
                continue
            if i == end:
                path = []
                while i != src:
                    path.append(self.position(i))
                    i = previous[i]
                return dict(path=path[::-1], cost=cost * self.g["scale"])
            x, y = i % self.cols, i // self.cols
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if not (0 <= x + dx < self.cols and 0 <= y + dy < self.rows):
                        continue
                    j = i + dx + dy * self.cols
                    new = cost + (2 if j in self.rough else 1)
                    if j in occupied or new >= costs.get(j, float("inf")):
                        continue
                    if (
                        dx
                        and dy
                        and not all(
                            self.clear(i, k) and self.clear(k, j)
                            for k in (i + dx, i + dy * self.cols)
                        )
                    ):
                        continue
                    if self.clear(i, j):
                        costs[j], previous[j] = new, i
                        heappush(queue, (new, j))
        return None

    def distance(self, a, b):
        i, j = self.cell(a), self.cell(b)
        return (
            max(abs(i % self.cols - j % self.cols), abs(i // self.cols - j // self.cols))
            * self.g["scale"]
        )

    def aim(self, a, b):
        i, j = self.cell(a), self.cell(b)
        start, end = self.center(i), self.center(j)
        visible = self.line(start, end)
        cover = j in self.g["cover"]
        for k in self.blocked | set(self.g["cover"]):
            x, y = self.center(k)
            if k in (i, j):
                continue
            if crosses(start, end, (x - 0.49, y - 0.49), (x + 0.49, y + 0.49)) or crosses(
                start, end, (x - 0.49, y + 0.49), (x + 0.49, y - 0.49)
            ):
                if k in self.blocked:
                    visible = False
                else:
                    cover = True
        return dict(distance=self.distance(a, b), sight=visible, cover=cover)

    def area(self, a, dest, shape, size, units):
        x, y = self.center(self.cell(a))
        tx, ty = self.center(self.cell(dest))
        dx, dy = tx - x, ty - y
        length = hypot(dx, dy)
        radius = size / self.g["scale"]
        result = []
        for u in units:
            px, py = self.center(self.cell(u))
            dot = (px - x) * dx + (py - y) * dy
            cross = abs((px - x) * dy - (py - y) * dx)
            if shape == "circle":
                inside = hypot(px - tx, py - ty) <= radius
            else:
                inside = 0 < dot <= radius * length and cross <= (
                    dot / 2 if shape == "cone" else length / 2
                )
            if inside and self.aim(dest if shape == "circle" else a, u)["sight"]:
                result.append(u["slot"])
        return result


def mobility(seat, board, unit):
    combat = seat.encounter.state.get("combat") or {}
    actor = unit.get("actor")
    g = board["grid"]
    stats = (
        seat.encounter.stats
        if actor == "pc"
        else seat.encounter.allies.get(actor) or seat.encounter.npcs.get(actor, {})
    )
    speed = unit.get("speed")
    if speed is None:
        speed = stats.get("速度", stats.get("移动力", stats.get("MOV")))
        if type(speed) not in (int, float):
            speed = 30 if getattr(seat, "system", "coc") == "dnd" else 8
        if g["unit"] == "格":
            speed = speed / 5 if getattr(seat, "system", "coc") == "dnd" else speed
        elif g["unit"] == "米" and getattr(seat, "system", "coc") == "dnd":
            speed *= 0.3
    flags = combat.get("conditions", {}).get(actor, {})
    if any(s in flags for s in ("束缚", "擒抱", "定身", "麻痹", "震慑", "昏迷", "失能")):
        speed = 0
    elif "减速" in flags or "倒地" in flags:
        speed /= 2
    spent = combat.get("travel", {}).get(str(actor), {})
    used = spent.get("used", 0) if spent.get("round") == combat.get("round") else 0
    return dict(
        speed=speed,
        remaining=max(0, speed - used),
        used=used,
        reach=unit.get("reach") or g["scale"],
        range=unit.get("range"),
        spell=unit.get("spell"),
    )
