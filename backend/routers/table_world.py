"""Owner-only world projection and atomic manual GM checkpoints."""

import json
from contextlib import closing

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from .. import api_keys
from ..auth import CurrentUser, require_admin
from ..services import world_calendar, keeper_store, prep_launch, table_events, world_memory
from ..services.campaigns.turns import stamp
from ..services.host_world import World

router = APIRouter()


class Request(BaseModel):
    branch: str = Field(min_length=1, max_length=128)
    revision: int = Field(ge=0)
    action: str = ""
    args: dict = Field(default_factory=dict)
    generation: str = ""
    month: str = Field(default="", max_length=7)


WRITES = (
    "resolve_prep_review",
    "advance_until",
    "record_world",
    "plan_event",
    "cancel_plan",
    "set_calendar",
    "advance_time",
    "finish_event",
    "schedule_event",
    "track_thread",
    "close_thread",
)
READS = ("calendar_month", "recall_world", "npc_view", "world_status", "world_archive", "prep_review")


def apply(world, action, args):
    if action in WRITES:
        return world.act(action, **args)
    raise HTTPException(422, "未知操作。")


def project(world, manual, module):
    result = dict(
        manual=manual,
        rows=world_memory.projection(world.private, manual),
        minute=world.now,
        origin=world.world["origin"],
    )
    result.update(world_calendar.summary(world, manual))
    result["time"] = world.status()["time"]
    if manual:
        if review := world.status().get("prepReview"):
            result["prepReview"] = review
        result["appointments"] = [r for r in world.status()["records"] if r["kind"] == "event"]
        result["people"] = [
            {k: r.get(k) for k in ("name", "text", "goal", "disclosure")}
            for r in module.get("entries", [])
            if r.get("kind") in ("人物", "NPC", "怪物")
        ]
    return result


@router.post("/world", openapi_extra=api_keys.EXCLUDED, include_in_schema=False)
def inspect(item: Request, response: Response, user: CurrentUser = Depends(require_admin)):
    from . import table_data

    api_keys.assert_session(user)
    response.headers["Cache-Control"] = "private, no-store"
    key = user.id, item.branch
    generation = table_data.scope(user)["generation"]
    with closing(table_data.connect()) as db, db:
        db.execute("BEGIN IMMEDIATE" if item.action else "BEGIN")
        version = table_data.revision(db, user.id)
        if version != item.revision or item.action and item.generation != generation:
            raise HTTPException(409, "存档已变化，请重新打开世界记录。")

        def read(kind, ref):
            row = db.execute(
                "SELECT body FROM library WHERE owner=? AND kind=? AND id=?", (user.id, kind, ref)
            ).fetchone()
            if not row:
                raise HTTPException(404, "找不到存档或模组。")
            return json.loads(row[0])

        game = read("sessions", item.branch)
        if (
            not isinstance(game.get("turns"), list)
            or not isinstance(game.get("state"), dict)
            or not game["state"].get("actors")
        ):
            raise HTTPException(409, "存档缺少角色或回合信息。")
        manual = game.get("hostManual") is True
        module = prep_launch.private_module(
            db, user.id, read("modules", game["moduleId"]), item.branch
        )
        state = {}
        if keeper_store.exists(db):
            last = db.execute(
                "SELECT state FROM keeper_history WHERE owner=? AND branch=? AND module=? "
                "ORDER BY position DESC LIMIT 1",
                (*key, game["moduleId"]),
            ).fetchone()
            if last:
                journal = keeper_store.Journal(
                    user.id, game, generation, version, table_data.connect, module
                )
                state = journal.restore(json.loads(last[0]))
        if "prepInitial" in module and "prepVersion" not in state:
            state.update(module["prepInitial"], prepVersion=module["prepVersion"])
        turns = game["turns"]
        world = World(state, game["state"], {"clues": []}, len(turns) + 1, "")
        if item.action in READS:
            if not manual:
                raise HTTPException(403, "仅手动主持可查询私有记录。")
            try:
                result = world.act(item.action, **item.args)
            except (TypeError, KeyError, ValueError) as exc:
                raise HTTPException(422, "请核对查询参数。") from exc
            return dict(result, revision=version, generation=generation)
        if item.action:
            if not manual or game.get("hostPending") or game.get("hostCheck"):
                raise HTTPException(403, "请在手动主持且无待处理回合时修改。")
            try:
                result = apply(world, item.action, item.args)
            except (TypeError, ValueError, KeyError, OverflowError) as exc:
                raise HTTPException(422, "请核对记录内容。") from exc
            if "error" in result:
                raise HTTPException(422, result["error"])
            version += 1
            if "time" in world.reply:
                game["state"]["time"] = world.reply["time"]
            turns.append(
                dict(
                    role="system",
                    note=True,
                    privateTo="player",
                    speaker="世界记录",
                    text="主持更新世界记录",
                )
            )
            keeper_store.schema(db)
            stamp(db, user.id, game, version)
            keeper_store.saved(db, user.id, game, generation)
            journal = keeper_store.Journal(
                user.id, game, generation, version, table_data.connect, module
            )
            state.update(_scope=journal.scope, _base=journal.base, _mapScope=journal.map_scope)
            db.execute(
                "INSERT INTO keeper_history VALUES(?,?,?,?,?,?)",
                (*key, game["moduleId"], len(turns) - 1, journal.anchor, json.dumps(state)),
            )
            db.execute(
                "UPDATE library SET body=? WHERE owner=? AND kind='sessions' AND id=?",
                (json.dumps(game, ensure_ascii=False), *key),
            )
            db.execute("UPDATE revisions SET rev=? WHERE owner=?", (version, user.id))
        data = project(world, manual, module)
        if item.month and not item.action:
            try:
                data.update(world_calendar.calendar_month(world, item.month, manual))
            except (ValueError, OverflowError) as exc:
                raise HTTPException(422, "月份超出范围。") from exc
    if item.action:
        table_events.notify(key)
    return dict(data, revision=version, generation=generation)
