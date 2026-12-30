"""Atomic hand-off. The public library only receives a shell and the selected party."""

import json
from sqlite3 import Connection
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field

from . import prep_tasks as tasks, prep_book, prep_media


class PrepActor(tasks.Strict):
    id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=200)
    stats: dict[str, int | float] = Field(min_length=1, max_length=1000)
    items: list[str] = Field(max_length=1000)
    persona: str | None = None
    link: dict


class PrepMember(tasks.Strict):
    actor: PrepActor
    updated: str | None


class PrepTeam(tasks.Strict):
    version: str
    members: list[PrepMember] = Field(min_length=1, max_length=8)
    confirmation: str | None = None
    accept_risk: bool = False


def cards(user: Any, members: list[PrepMember], system: str) -> list[str]:
    from ..config import SessionLocal
    from ..routers.characters.core import get_character

    versions = []
    ids = set()
    with SessionLocal() as db:
        for member in members:
            cid = member.actor.link.get("id")
            if not isinstance(cid, str) or cid in ids:
                raise HTTPException(422, "请重新选择角色。")
            ids.add(cid)
            card = get_character(cid, user, db)
            ref = card["schema_ref"].lower()
            if (
                card["schema_missing"]
                or card["updated_at"] != member.updated
                or card["name"] != member.actor.name
                or (system == "dnd" and ("cthulhu" in ref or ref.startswith("coc")))
                or (system == "coc" and ("dungeons" in ref or ref.startswith("dnd")))
            ):
                raise HTTPException(409, "角色卡或规则已变化，请重新核对。")
            versions.append(
                tasks.digest(
                    tasks.encode(
                        [card[k] for k in ("id", "updated_at", "schema_ref", "data", "computed")]
                    )
                )
            )
    return versions


def load_book(db: Connection, owner: str, task: dict) -> dict:
    row = db.execute(
        "SELECT book FROM prep_books WHERE owner=? AND task=? AND version=?",
        (owner, task["id"], task["version"]),
    ).fetchone()
    if not row or tasks.digest(row[0]) != task["version"]:
        raise HTTPException(409, "主持资料版本不匹配，请重新备团。")
    return json.loads(row[0])


def launch(
    db: Connection, user: Any, task: dict, module: dict, team: PrepTeam, revision: int
) -> dict:
    owner = user.id
    book = load_book(db, owner, task)
    if "public" in book and prep_media.collect(module) != book["public"]:
        raise HTTPException(409, "公开素材已变化，请重新核对授权。")
    from . import prep_maps
    prep_maps.verify(db,owner,task,book)
    prep_maps.check_metadata(user,task,db)
    if book.get("mapVersion"):
        from . import atlas

        try:
            plan = atlas.load(db, owner, task["draft_id"], book["mapVersion"])
        except (TypeError, ValueError):
            plan = None
        if not plan or plan.issues():
            raise HTTPException(409, "开团地图版本缺失，请恢复配套备份或重新备团。")
    versions = cards(user, team.members, task["system"])
    actors = [m.actor.model_dump(exclude_none=True) for m in team.members]
    if len(set(a["id"] for a in actors)) != len(actors):
        raise HTTPException(422, "角色编号重复。")
    try:
        trial = prep_book.trial(book, actors)
    except (ValueError, KeyError, TypeError):
        raise HTTPException(409, "试跑未通过，请核对事件和数值。") from None
    stamp = tasks.digest(tasks.encode([task["id"], task["version"], versions, actors]))
    if not team.confirmation:
        task["preview"] = stamp
        task["trial"] = trial
        tasks.save(db, owner, task)
        return dict(
            confirmation=stamp,
            map_set_version=book.get("mapSetVersion"),
            risks=trial["risks"],
            blockers=trial["blockers"],
            checks=len(trial["tests"]),
            untested=len(trial["untested"]),
            world=trial.get("world", {}),
            handoff=book["card"].get("handoff", {}),
        )
    if (
        team.confirmation != stamp
        or task.get("preview") != stamp
        or trial["blockers"]
        or (trial["risks"] and not team.accept_risk)
    ):
        raise HTTPException(409, "请重新核对开团卡及风险。")
    branch = str(uuid4())
    mid = task["draft_id"]
    title = module.get("title") or "新冒险"
    shell = dict(
        id=mid, title=title + " · 已备团", system=task["system"], entries=[], prepared=True
    )
    if "public" in book:
        shell.update(book["public"])
        if book.get("mapVersion"):
            shell["assets"] = [a for a in shell.get("assets", []) if a.get("kind") != "map"]
    session = dict(
        id=branch,
        moduleId=mid,
        title=title,
        mode="solo",
        codexHost=True,
        prepared=True,
        turns=[],
        state=dict(
            actors=actors,
            scene="序章",
            time=trial["initial"].get("world", {}).get("time", ""),
            known=[],
            goals=[],
        ),
    )
    db.execute(
        "CREATE TABLE IF NOT EXISTS prep_bindings(owner TEXT, module TEXT, task TEXT, PRIMARY KEY(owner,module))"
    )
    if book.get("mapVersion"):
        atlas.pin(db, owner, session, book["mapVersion"])
    db.execute("INSERT INTO prep_bindings VALUES (?,?,?)", (owner, mid, task["id"]))
    for kind, value in (("modules", shell), ("sessions", session)):
        db.execute(
            "INSERT INTO library VALUES (?,?,?,?)", (owner, kind, value["id"], tasks.encode(value))
        )
    db.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)", (owner, revision + 1))
    task.update(branch=branch, versions=versions, initial=trial["initial"], state="launched")
    tasks.save(db, owner, task)
    return dict(branch=branch, module=mid)


def project_media(book: dict, media: dict) -> tuple[list[dict], list[dict]]:
    public = {e["id"]: e["name"] for e in media.get("entries", [])}
    targets = prep_media.unique(book["entries"], prep_media.entry_key)
    assets = []
    for a in media.get("assets", []):
        e = targets.get(("场景", public.get(a["entryId"])))
        if e:
            e["preparedPublicScene"] = True
            assets.append(dict(a, entryId=e["id"]))
    resources = [*media.get("resources", []), *book.get("deploymentResources", {}).values()]
    return assets, resources


def private_module(db: Connection, owner: str, branch_module: dict, branch: str) -> dict:
    from .prep_progress import edition

    for field in (
        "prepRoot",
        "prepInitial",
        "prepVersion",
        "prepRewards",
        "prepAssets",
        "prepScopeAssets",
        "prepScopeResources",
    ):
        branch_module.pop(field, None)
    if not db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='prep_bindings'"
    ).fetchone():
        return branch_module
    row = db.execute(
        "SELECT task FROM prep_bindings WHERE owner=? AND module=?", (owner, branch_module["id"])
    ).fetchone()
    if not row:
        return branch_module
    task = tasks.load(db, owner, row[0])
    root = load_book(db, owner, task)
    book = edition(db, owner, branch, branch_module["id"], root)
    if branch_module.get("system") != book["system"]:
        raise HTTPException(409, "开团版本与规则不匹配。")
    media = (book if "handoffScope" in book else root).get("public", {})
    assets, resources = project_media(book, media)
    # A narrower media grant must not invalidate the campaign's historical checkpoint.
    # Retain the first edition's exact scope bytes only for Journal's identity check.
    scope_assets, scope_resources = (
        project_media(root, root.get("public", {}))
        if book is not root and "handoffScope" in book
        else (assets, resources)
    )
    return dict(
        assets=assets,
        resources=resources,
        prepScopeAssets=scope_assets,
        prepScopeResources=scope_resources,
        scenePlans=book.get("scenePlans", []),
        prepAssets=dict(
            **book.get("card", {}).get("handoff", {}), issues=book.get("pendingAssets", [])[:24]
        ),
        id=branch_module["id"],
        title=branch_module["title"],
        system=book["system"],
        entries=book["entries"],
        mapVersion=root.get("mapVersion"),
        prepRoot=task["version"],
        prepRewards=[
            e["detail"]["reward"] for e in book["entries"] if e.get("detail", {}).get("reward")
        ],
        prepInitial=task["initial"],
        prepVersion=task["version"],
    )
