"""Extract bounded faces from the UVTT wall graph. Do not invent missing wall segments."""

from collections import defaultdict
from math import atan2, dist


def xy(p):
    return round(p["x"], 5), round(p["y"], 5)


def on(p, a, b):
    return (
        min(a[0], b[0]) - 0.00001 <= p[0] <= max(a[0], b[0]) + 0.00001
        and min(a[1], b[1]) - 0.00001 <= p[1] <= max(a[1], b[1]) + 0.00001
        and abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) < 0.00001
    )


def contains(poly, p):
    inside = False
    x, y = p
    for a, b in zip(poly, poly[1:] + poly[:1]):
        if on(p, a, b):
            return True
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            inside = not inside
    return inside


def faces(data):
    walls = [
        (xy(a), xy(b)) for line in data.get("line_of_sight") or [] for a, b in zip(line, line[1:])
    ]
    portals = [
        tuple(map(xy, d["bounds"]))
        for d in data.get("portals") or []
        if len(d.get("bounds", [])) == 2
    ]
    segments = walls + portals
    if len(segments) > 1200:
        return []
    vertices = {p for edge in segments for p in edge}
    graph = defaultdict(set)
    for a, b in segments:
        points = sorted((p for p in vertices if on(p, a, b)), key=lambda p: dist(p, a))
        for u, v in zip(points, points[1:]):
            graph[u].add(v)
            graph[v].add(u)
    around = {
        p: sorted(vs, key=lambda q: atan2(q[1] - p[1], q[0] - p[0])) for p, vs in graph.items()
    }
    visited = set()
    polygons = []
    for origin, neighbors in around.items():
        for neighbor in neighbors:
            a, b = origin, neighbor
            ring = []
            while (a, b) not in visited:
                visited.add((a, b))
                ring.append(a)
                order = around[b]
                a, b = b, order[order.index(a) - 1]
            if not 3 <= len(ring) <= 64 or len(set(ring)) != len(ring):
                continue
            area = sum(x * v - y * u for (x, y), (u, v) in zip(ring, ring[1:] + ring[:1])) / 2
            if area > 0.05:
                polygons.append(ring)
    return sorted(polygons, key=lambda ring: min((p[1], p[0]) for p in ring))[:120]


def midpoint(portal):
    a, b = map(xy, portal["bounds"])
    return (a[0] + b[0]) / 2, (a[1] + b[1]) / 2


def adjacent(rooms, portal):
    mid = midpoint(portal)
    return [
        r
        for r in rooms
        if r.floor == 1
        and any(on(mid, a, b) for a, b in zip(r.points, r.points[1:] + r.points[:1]))
    ]
