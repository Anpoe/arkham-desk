"""Private checkpoints in the paired library, keyed by server-stamped turn origins."""
from contextlib import closing, contextmanager
import hashlib
import json
import secrets

from fastapi import HTTPException


def schema(db):
    db.execute("""CREATE TABLE IF NOT EXISTS exploration_material(
        owner TEXT, branch TEXT, version TEXT, art TEXT, tile TEXT,
        PRIMARY KEY(owner,branch,version,art))""")
    db.execute("""CREATE TABLE IF NOT EXISTS keeper_pending(
        owner TEXT, branch TEXT, module TEXT, generation TEXT, origin TEXT,
        rolls TEXT NOT NULL, answer TEXT, state TEXT, PRIMARY KEY(owner,branch))""")
    db.execute("""CREATE TABLE IF NOT EXISTS keeper_history(
        owner TEXT, branch TEXT, module TEXT, position INTEGER, origin TEXT, state TEXT,
        PRIMARY KEY(owner,branch,position))""")


def origin(turn):
    return (turn.get("_origin") or {}).get("id") if isinstance(turn, dict) else None


def exists(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='keeper_pending'").fetchone()


def receipt(connect, owner, branch, module, generation, turn):
    """The same atomic checkpoint that saves the answer proves its delivery.

    A copied branch inherits history, but never the right to verify its parent's tokens.
    Removing or rewinding a checkpoint removes the proof too.
    """
    db = connect(False)
    if db is None:
        return "unconfirmed"
    with closing(db):
        db.execute("BEGIN")
        if not exists(db):
            return "unconfirmed"
        key = owner, branch, module, json.dumps([generation, branch, turn])
        if db.execute(
            "SELECT 1 FROM keeper_pending WHERE owner=? AND branch=? AND module=? "
            "AND answer IS NOT NULL AND json_extract(state, '$._mcpReceipt')=? AND generation=?",
            (*key, generation),
        ).fetchone():
            return "staged"
        if db.execute(
            "SELECT 1 FROM keeper_history WHERE owner=? AND branch=? AND module=? "
            "AND json_extract(state, '$._mcpReceipt')=? ORDER BY position DESC LIMIT 1", key,
        ).fetchone():
            return "saved"
        return "unconfirmed"


def remove(db, owner, branch):
    if exists(db):
        schema(db)
        db.execute("DELETE FROM exploration_material WHERE owner=? AND branch=?", (owner, branch))
        db.execute("DELETE FROM keeper_pending WHERE owner=? AND branch=?", (owner, branch))
        db.execute("DELETE FROM keeper_history WHERE owner=? AND branch=?", (owner, branch))


def saved(db, owner, doc, generation):
    """Called after stamp, inside the library write transaction, before replacing the document."""
    if not exists(db):
        return
    branch, module = doc["id"], doc["moduleId"]
    key = owner, branch
    turns = doc.get("turns") if isinstance(doc.get("turns"), list) else []
    prior = db.execute("SELECT body FROM library WHERE owner=? AND kind='sessions' AND id=?", key).fetchone()
    old = json.loads(prior[0]) if prior else {}
    previous_turns = old.get("turns") if isinstance(old.get("turns"), list) else []
    if prior and old.get("moduleId") != module:
        remove(db, *key)
        return
    for index, (a, b) in enumerate(zip(turns, previous_turns)):
        if origin(a) != origin(b):
            db.execute("DELETE FROM keeper_history WHERE owner=? AND branch=? AND position>=?",
                       (*key, index))
            break
    else:
        index = min(len(turns), len(previous_turns))
    prefix_intact = index == len(previous_turns)
    consumed = False
    if prior and turns and isinstance(turns[-1], dict) and turns[-1].get("hostKind") == "roll":
        roll = turns[-1]
        if (prefix_intact and len(turns) == len(previous_turns) + 1 and not old.get("hostPending")
                and old.get("hostCheck") and old["hostCheck"] == roll.get("hostCheck")
                and origin(roll) and roll.get("hostEvent") == doc.get("hostPending")
                and not any(isinstance(t, dict) and t.get("hostKind") == "roll"
                            and t.get("hostCheck") == old["hostCheck"] for t in previous_turns)):
            roll["_origin"]["requested"] = True
            consumed = True
    if old.get("hostCheck") and old.get("hostCheck") != doc.get("hostCheck") and not consumed:
        # A declined roll cannot be reactivated by pasting the old public check back.
        last = db.execute("SELECT position,state FROM keeper_history WHERE owner=? AND branch=? "
                          "ORDER BY position DESC LIMIT 1", key).fetchone()
        if last:
            current = json.loads(last[1])
            if current.get("requested") == old["hostCheck"]:
                actor = current["requested"].get("actorId")
                for key, mind in current.get("team", {}).items():
                    if json.loads(key)[0] == actor and mind.get("phase") == "待检定":
                        mind.update(phase="取消", task="")
                del current["requested"]
                current.pop("exchange", None)
                current.pop("pendingProp", None)
                db.execute("UPDATE keeper_history SET state=? WHERE owner=? AND branch=? AND position=?",
                           (json.dumps(current), *key, last[0]))
    # stamp() only preserves parent origins inside the verified common prefix.
    parent = doc.get("parentId")
    if not prior and isinstance(parent, str) and parent != branch:
        for pos, anchor, state in db.execute(
            "SELECT position,origin,state FROM keeper_history WHERE owner=? AND branch=? AND module=?",
            (owner, parent, module),
        ).fetchall():
            if pos < len(turns) and origin(turns[pos]) == anchor:
                db.execute("INSERT INTO keeper_history VALUES(?,?,?,?,?,?)",
                           (owner, branch, module, pos, anchor, state))
    # A rewrite cannot keep the private future of a removed scene.
    for pos, anchor in db.execute(
        "SELECT position,origin FROM keeper_history WHERE owner=? AND branch=? ORDER BY position", key
    ).fetchall():
        if pos >= len(turns) or origin(turns[pos]) != anchor:
            db.execute("DELETE FROM keeper_history WHERE owner=? AND branch=? AND position>=?",
                       (*key, pos))
            break
    row = db.execute("SELECT origin,answer,state,generation FROM keeper_pending WHERE owner=? AND branch=?",
                     key).fetchone()
    if not row:
        return
    previous, answer, state, epoch = row
    if turns and origin(turns[-1]) == previous and doc.get("hostPending") and epoch == generation:
        if (old.get("state") == doc.get("state") and old.get("teamOptions") == doc.get("teamOptions")
                and old.get("hostPending") == doc["hostPending"]
                and old.get("hostCheck") == doc.get("hostCheck") and old.get("turns") == turns):
            return
        # Keep the dice but never apply an old answer on top of a manual correction.
        db.execute("UPDATE keeper_pending SET answer=NULL,state=NULL WHERE owner=? AND branch=?", key)
        return
    if state and answer and generation == epoch and prior and prefix_intact:
        index = len(previous_turns)
        if (0 < index < len(turns) and origin(turns[index - 1]) == previous
                and origin(turns[index]) and turns[index].get("role") == "assistant"
                and turns[index].get("text") == json.loads(answer)["text"]):
            db.execute("INSERT INTO keeper_history VALUES(?,?,?,?,?,?)",
                       (owner, branch, module, index, origin(turns[index]), state))
    db.execute("DELETE FROM keeper_pending WHERE owner=? AND branch=?", key)


class Journal:
    def __init__(self, owner, game, generation, revision, connect, module):
        self.mcp_turn = None
        self.key = (owner, game["id"])
        self.module = game["moduleId"]
        self.generation = generation
        self.anchor = origin(game["turns"][-1])
        self.revision = revision
        self.connect = connect
        actor = game["state"]["actors"][0]
        scope = [module.get("system"), module.get("title"), module.get("prepRoot", module.get("entries")),
                 module.get("prepScopeAssets", module.get("assets")),
                 module.get("prepScopeResources", module.get("resources")),
                 (game.get("hostCampaign") or {}).get("id"), actor.get("id"),
                 (actor.get("link") or {}).get("id")]
        # Token artwork has no bearing on actor stats, rules or the private
        # encounter. Preserve older saves both with and without these images.
        self.art_variants = set()
        if scope[3] and any(a.get("prepArtwork") and not a.get("public") for a in scope[3]):
            scope[3] = [a for a in scope[3] if not a.get("prepArtwork") or a.get("public")] or None
        resources = scope[4]
        if resources and any(a.get("kind") == "token" for a in resources):
            self.art_variants.add(hashlib.sha256(json.dumps(scope, sort_keys=True).encode()).hexdigest())
            scope[4] = [a for a in resources if a.get("kind") != "token"]
            if not scope[4]:
                self.art_variants.add(hashlib.sha256(json.dumps(
                    [*scope[:4], None, *scope[5:]], sort_keys=True).encode()).hexdigest())
        self.base = hashlib.sha256(json.dumps(scope, sort_keys=True).encode()).hexdigest()
        if len(game["state"]["actors"]) > 1:
            scope.append([(a.get("id"), (a.get("link") or {}).get("id")) for a in game["state"]["actors"][1:]])
        self.map_scope = hashlib.sha256(json.dumps([owner, self.module, scope[0], *scope[5:]],
                                                   sort_keys=True).encode()).hexdigest()
        self.scope = hashlib.sha256(json.dumps(scope, sort_keys=True).encode()).hexdigest()
        if not self.anchor:
            raise HTTPException(409, "缺少行动来源，请重新保存。")

    @contextmanager
    def transaction(self):
        db = self.connect(False)
        if db is None:
            raise HTTPException(409, "找不到配套存档。")
        with closing(db), db:
            db.execute("BEGIN IMMEDIATE")
            rev = db.execute("SELECT rev FROM revisions WHERE owner=?", self.key[:1]).fetchone()
            if not rev or rev[0] != self.revision:
                raise HTTPException(409, "存档已变化，已停止结算。")
            schema(db)
            row = db.execute("SELECT module,generation,origin FROM keeper_pending WHERE owner=? AND branch=?",
                             self.key).fetchone()
            if row and row[0] == self.module and row[2] == self.anchor and row[1] != self.generation:
                # Restored backups require fresh authorization. The recorded dice still stand.
                db.execute("UPDATE keeper_pending SET generation=?,answer=NULL,state=NULL "
                           "WHERE owner=? AND branch=?", (self.generation, *self.key))
            elif row != (self.module, self.generation, self.anchor):
                db.execute("INSERT OR REPLACE INTO keeper_pending VALUES(?,?,?,?,?,'{}',NULL,NULL)",
                           (*self.key, self.module, self.generation, self.anchor))
            yield db

    def status(self):
        """Read only. Looking at a pending event must not create a dispatch record."""
        db = self.connect(False)
        if db is None:
            raise HTTPException(409, "找不到配套存档。")
        with closing(db):
            db.execute("BEGIN")
            if db.execute("SELECT rev FROM revisions WHERE owner=?", self.key[:1]).fetchone() != (self.revision,):
                raise HTTPException(409, "存档已变化，请刷新后核对。")
            if not exists(db):
                return "saved"
            row = db.execute("SELECT generation,answer,state FROM keeper_pending "
                             "WHERE owner=? AND branch=? AND module=? AND origin=?",
                             (*self.key, self.module, self.anchor)).fetchone()
            if not row:
                return "saved"
            epoch, answer, state = row
            if epoch == self.generation and answer and state and json.loads(state).get("_scope") == self.scope:
                return "ready"
            return "uncertain"

    def restore(self, state):
        state.pop("_mcpReceipt", None)
        map_scope = state.pop("_mapScope", None)
        old_scope = state.pop("_scope", None)
        same_story = state.pop("_base", old_scope) in {self.base, *self.art_variants}
        if not old_scope or old_scope != self.scope and not same_story:
            pinned = state.get("exploration") if map_scope == self.map_scope else None
            # Older checkpoints have no scope proof. Only the already displayed
            # request can migrate. evaluate() verifies actor, rules and dice anew.
            state = {"requested": state["requested"]} if state.get("requested") else {}
            if pinned:
                state["exploration"] = pinned
        return state

    def load(self):
        with self.transaction() as db:
            answer, pending = db.execute("SELECT answer,state FROM keeper_pending WHERE owner=? AND branch=?",
                                         self.key).fetchone()
            if answer and (not pending or json.loads(pending).get("_scope") != self.scope):
                db.execute("UPDATE keeper_pending SET answer=NULL,state=NULL WHERE owner=? AND branch=?", self.key)
                answer = None
            last = db.execute("SELECT state FROM keeper_history WHERE owner=? AND branch=? AND module=? "
                              "ORDER BY position DESC LIMIT 1", (*self.key, self.module)).fetchone()
            state = json.loads(last[0]) if last else {}
            state = self.restore(state)
            return state, json.loads(answer) if answer else None

    @contextmanager
    def pending_rolls(self):
        with self.transaction() as db:
            row = db.execute("SELECT rolls FROM keeper_pending WHERE owner=? AND branch=?", self.key)
            rolls = json.loads(row.fetchone()[0])
            yield rolls
            db.execute("UPDATE keeper_pending SET rolls=? WHERE owner=? AND branch=?",
                       (json.dumps(rolls), *self.key))

    def roll(self, ref, skill, target, difficulty, sides=100):
        with self.pending_rolls() as rolls:
            slot = ref + ":" + skill.casefold()
            if slot in rolls:
                old = rolls[slot]
                return old[2] if old[:2] == [target, difficulty] else None
            if len(rolls) - int("@oracle" in rolls) >= (96 if ref.startswith("@") else 16):
                return None
            value = secrets.randbelow(sides) + 1
            rolls[slot] = [target, difficulty, value]
            return value

    def stage(self, answer, encounter):
        state = dict(encounter.state, _base=self.base, _scope=self.scope, _mapScope=self.map_scope)
        if self.mcp_turn:
            state["_mcpReceipt"] = json.dumps([self.generation, self.key[1], self.mcp_turn])
        with self.transaction() as db:
            db.execute("UPDATE keeper_pending SET answer=?, state=? WHERE owner=? AND branch=?",
                       (json.dumps(answer), json.dumps(state), *self.key))
