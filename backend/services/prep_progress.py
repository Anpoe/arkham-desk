"""Private edition changes are anchored to a verified turn, never to the whole campaign."""

import json
from fastapi import HTTPException
from . import keeper_store, prep_tasks as tasks, prep_launch, prep_book, prep_world


class Update(tasks.Strict):
    branch: str
    confirmation: str | None = None
    restore: bool = False


def checkpoint(db, owner, branch, mid):
    if not keeper_store.exists(db):
        return None
    return db.execute(
        "SELECT position,origin,state FROM keeper_history WHERE owner=? AND branch=? AND module=? ORDER BY position DESC LIMIT 1",
        (owner, branch, mid),
    ).fetchone()


def edition(db, owner, branch, mid, base):
    record = checkpoint(db, owner, branch, mid)
    version = json.loads(record[2]).get("prepEdition") if record else None
    if not version:
        return base
    row = db.execute(
        "SELECT body FROM prep_editions WHERE owner=? AND module=? AND version=?",
        (owner, mid, version),
    ).fetchone()
    if not row or tasks.digest(row[0]) != version:
        raise HTTPException(409, "备团修订快照缺失，请恢复配套备份。")
    return json.loads(row[0])


def upgrade_pending(state: dict, before: dict, after: dict) -> None:
    """Replace only untouched preparation reminders when a later edition can execute them."""
    world = state.get("world", {})
    records = world.get("records", {})
    reviews = world.get("prepReview", {})
    active = set(state.get("prepUsed", [])) | set(world.get("plans", {}))
    now = world.get("minute", 0)
    candidates = (records.keys() | reviews.keys()) & before.keys() & after.keys()
    for ref in candidates - active:
        reminder = records.get(ref)
        check = reviews.get(ref, {})
        if "closed" in check or check.get("at") is not None and check["at"] <= now:
            continue
        if reminder and (
            reminder.get("source") != "prep"
            or reminder.get("kind") != "event"
            or reminder.get("status") != "scheduled"
            or reminder["at"] <= now
        ):
            continue
        entry = after[ref]
        detail = entry.get("detail", {})
        if (
            entry["kind"] == "事件"
            and detail.get("plan")
            and not before[ref].get("detail", {}).get("plan")
        ):
            # The existing trigger has not happened. Keep its stable ref for attached threads.
            records.pop(ref, None)
            reviews.pop(ref, None)
        elif entry["kind"] == "人物" and detail.get("facts"):
            reviews.pop(ref, None)


def update(db, owner, task, body):
    row = db.execute(
        "SELECT body FROM library WHERE owner=? AND kind='sessions' AND id=?", (owner, body.branch)
    ).fetchone()
    if (
        not row
        or not db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='prep_bindings'"
        ).fetchone()
    ):
        raise HTTPException(404, "找不到已备团分支。")
    game = json.loads(row[0])
    mid = game["moduleId"]
    binding = db.execute(
        "SELECT task FROM prep_bindings WHERE owner=? AND module=?", (owner, mid)
    ).fetchone()
    if not binding or game.get("hostPending") or game.get("hostCheck"):
        raise HTTPException(409, "请先完成当前行动与检定。")
    original = tasks.load(db, owner, binding[0])
    if (
        original["spec"]["module"] != task["spec"]["module"]
        or original["system"] != task["system"]
        or original["spec"]["document"] != task["spec"]["document"]
        or original["spec"].get("extra_documents", []) != task["spec"].get("extra_documents", [])
    ):
        raise HTTPException(409, "只能更新同一份原文和规则的存档。")
    rec = checkpoint(db, owner, body.branch, mid)
    if (
        not rec
        or rec[0] != len(game["turns"]) - 1
        or keeper_store.origin(game["turns"][-1]) != rec[1]
    ):
        raise HTTPException(409, "请在主持完成一次回应并保存后更新。")
    state = json.loads(rec[2])
    if state.get("combat") or state.get("requested"):
        raise HTTPException(409, "请先完成战斗和检定。")
    if body.restore:
        if not state.get("prepEdition"):
            raise HTTPException(409, "当前检查点没有可恢复的更新。")
        prior = db.execute(
            "SELECT rowid,prior FROM prep_revisions WHERE owner=? AND branch=? AND origin=? AND version=? ORDER BY rowid DESC LIMIT 1",
            (owner, body.branch, rec[1], state["prepEdition"]),
        ).fetchone()
        if not prior:
            raise HTTPException(409, "已推进剧情，不能以旧快照覆盖新事实。")
        proof = tasks.digest(tasks.encode(["restore", body.branch, row[0], rec[2], prior[0]]))
        if not body.confirmation:
            return dict(confirmation=proof, restore=True, risks=[])
        if body.confirmation != proof:
            raise HTTPException(409, "快照已变化，请重新核对。")
        db.execute(
            "UPDATE keeper_history SET state=? WHERE owner=? AND branch=? AND position=?",
            (prior[1], owner, body.branch, rec[0]),
        )
        db.execute("DELETE FROM prep_revisions WHERE rowid=?", (prior[0],))
        return dict(branch=body.branch)
    fresh = prep_launch.load_book(db, owner, task)
    current = edition(db, owner, body.branch, mid, prep_launch.load_book(db, owner, original))
    before = {e["id"]: e for e in current["entries"]}
    after = {e["id"]: e for e in fresh["entries"]}
    upgrade_pending(state, before, after)
    protected = set(state.get("prepUsed", [])) | set(state.get("world", {}).get("records", {}))
    for group in ("plans", "prepReview"):
        protected.update(state.get("world", {}).get(group, {}))
    protected.update(e["id"] for e in before.values() if e["name"] == game["state"]["scene"])
    changes = [k for k in before.keys() | after.keys() if before.get(k) != after.get(k)]
    kept = [k for k in changes if k in protected]
    for key in kept:
        if key in before:
            after[key] = before[key]
    # Keep dependencies of already established facts even when the new edition removed them.
    pending = list(protected)
    seen = set()
    while pending:
        key = pending.pop()
        if key in seen or key not in before:
            continue
        seen.add(key)
        for link in before[key].get("links") or []:
            target = link.get("to")
            if target not in after and target in before:
                after[target] = before[target]
                pending.append(target)
                kept.append(target)
        for name in before[key].get("detail", {}).get("requires", []):
            for target, row in before.items():
                if row["name"] == name and target not in after:
                    after[target] = row
                    pending.append(target)
                    kept.append(target)
    fresh["entries"] = list(after.values())
    prep_launch.prep_media.for_update(fresh, current)
    try:
        trial = prep_book.trial(fresh, game["state"]["actors"])
        prep_world.initialize(fresh, state, game["state"], before)
    except (KeyError, TypeError, ValueError, OverflowError):
        raise HTTPException(409, "新版本试跑失败，已保留原版本。") from None
    if trial["blockers"]:
        raise HTTPException(409, "新版本未通过试跑，已保留原版本。")
    raw = tasks.encode(fresh)
    version = tasks.digest(raw)
    proof = tasks.digest(tasks.encode([body.branch, row[0], rec[2], version]))
    if not body.confirmation:
        return dict(
            confirmation=proof,
            changed=len(set(changes) - set(kept)),
            preserved=len(set(kept)),
            risks=trial["risks"],
            world=prep_world.summary(state, fresh["entries"]),
            handoff=fresh["card"]["handoff"],
        )
    if proof != body.confirmation:
        raise HTTPException(409, "存档已变化，请重新预览。")
    db.execute(
        "CREATE TABLE IF NOT EXISTS prep_editions(owner TEXT,module TEXT,version TEXT,body TEXT,PRIMARY KEY(owner,module,version))"
    )
    db.execute("INSERT OR IGNORE INTO prep_editions VALUES (?,?,?,?)", (owner, mid, version, raw))
    db.execute(
        "CREATE TABLE IF NOT EXISTS prep_revisions(owner TEXT,branch TEXT,origin TEXT,version TEXT,prior TEXT)"
    )
    db.execute(
        "INSERT INTO prep_revisions VALUES (?,?,?,?,?)",
        (owner, body.branch, rec[1], version, rec[2]),
    )
    state["prepEdition"] = version
    state["prepVersion"] = task["version"]
    db.execute(
        "UPDATE keeper_history SET state=? WHERE owner=? AND branch=? AND position=?",
        (tasks.encode(state), owner, body.branch, rec[0]),
    )
    return dict(branch=body.branch)


def mark_progress(private, module, scene, reply):
    if "prepVersion" not in module:
        return
    names = {scene, reply.get("scene")}
    if scene == "序章":
        first = next((e for e in module["entries"] if e.get("kind") == "场景"), None)
        if first:
            names.add(first["name"])
    names.update(c["name"] for c in reply.get("clues", []))
    names.update(private.get("prepClaimed", []))
    used = set(private.get("prepUsed", []))
    used.update(e["id"] for e in module["entries"] if e.get("name") in names)
    private["prepUsed"] = sorted(used)


def grant(private, module, item, apply):
    unique = module.get("prepRewards", [])
    if item not in unique:
        return apply()
    claimed = private.setdefault("prepClaimed", [])
    if item in claimed:
        return {"error": "该物品已在本分支发放，请核对现有归属。"}
    result = apply()
    if "error" not in result:
        claimed.append(item)
    return result
