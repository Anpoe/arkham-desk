"""Observations in the coordinate system of the cropped, upright map."""

from typing import Literal, Annotated
from pydantic import Field
from . import prep_tasks as tasks, atlas

Ratio = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
Point = tuple[Ratio, Ratio]


class Site(tasks.Strict):
    number: atlas.Label
    label: atlas.Label
    polygon: list[Point] = Field(min_length=3, max_length=64)
    evidence: atlas.Label
    dark: bool = False


class Door(tasks.Strict):
    a: atlas.Label
    b: atlas.Label
    at: Point
    kind: Literal["door", "window", "path", "wall"]
    evidence: atlas.Label
    secret: bool = False
    locked: bool = False
    skill: str = ""


class Survey(tasks.Strict):
    purpose: Literal["参考", "探索", "线索", "战斗", "区域"]
    legend: str = Field(default="", max_length=400)
    variant: str = Field(default="主持原图", max_length=100)
    sites: list[Site] = Field(default_factory=list, max_length=160)
    doors: list[Door] = Field(default_factory=list, max_length=400)
    start: str = ""
    walls: list[tuple[Point, Point]] = Field(default_factory=list, max_length=1000)
    doubts: list[atlas.Label] = Field(default_factory=list, max_length=60)


def lines(asset, page):
    """Map PDF strokes into the rotated crop, never import as confirmed walls."""
    if asset["spread"]:
        return []
    x, y, w, h = asset["box"]

    def local(pt):
        a, b = (pt[0] - x) / w, (pt[1] - y) / h
        if not (0 <= a <= 1 and 0 <= b <= 1):
            return None
        for _ in range(asset["rotation"] // 90):
            a, b = 1 - b, a
        return [round(a, 5), round(b, 5)]

    result = []
    for pair in page.get("strokes", []):
        a, b = map(local, pair)
        if a and b and ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) > 0.001:
            result.append([a, b])
    return result


def convert(row, data):
    s = Survey.model_validate(data)
    row.update(mode=s.purpose, legend=s.legend, variant=s.variant)
    issues = row["sourceIssues"]
    issues.extend(s.doubts)
    if not s.sites:
        return None
    if s.start not in {x.number for x in s.sites}:
        issues.append("缺少入口依据")
    if len({x.number for x in s.sites}) != len(s.sites):
        issues.append("图号重复，请分层核对")
        return None
    pixels = max(row["width"], row["height"]) / 100

    def point(x):
        return (x[0] * row["width"] / pixels, x[1] * row["height"] / pixels)

    try:
        rooms = [
            atlas.Room(
                id=x.number,
                name=x.label,
                source=x.evidence,
                points=list(map(point, x.polygon)),
                dark=x.dark,
                private=True,
            )
            for x in s.sites
        ]
        links = [
            atlas.Passage(
                id="door-" + str(i + 1),
                a=d.a,
                b=d.b,
                kind=d.kind,
                via=point(d.at),
                source=d.evidence,
                secret=d.secret,
                locked=d.locked,
                skill=d.skill,
            )
            for i, d in enumerate(s.doors)
        ]
        issues.append("核对图例、入口和通道")
        return atlas.Plan(
            rooms=rooms,
            links=links,
            start=s.start or rooms[0].id,
            pixels=pixels,
            walls=[(point(a), point(b)) for a, b in s.walls],
        )
    except ValueError:
        issues.append("几何数据无效，请检查图块")
        return None
