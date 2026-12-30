"""Assign provenance inside the existing table save transaction, never trust input IDs."""

import json
from uuid import uuid4


def signature(turn):
    return [turn.get(k) for k in ("role", "text", "speaker", "privateTo", "witnesses",
                                  "note", "speakingAs", "mention", "speakerId", "hostKind", "hostEvent", "hostCheck", "hostDice", "propAction", "propIds", "pieceAction")]


def stamp(store, owner, doc, revision):
    if not isinstance(doc.get("turns"), list):
        return

    def load(key):
        row = store.execute(
            "SELECT body FROM library WHERE owner=? AND kind='sessions' AND id=?", (owner, key)
        ).fetchone()
        return json.loads(row[0]) if row else None

    prior = load(doc["id"])
    source = prior
    limit = len(doc["turns"])
    if prior is None and isinstance(doc.get("parentId"), str):
        source = load(doc["parentId"])
        at = doc.get("branchAt")
        limit = max(0, at - 1) if isinstance(at, int) else 0
    if not source or source.get("moduleId") != doc["moduleId"]:
        source = {}
    old = source.get("turns") or []
    prefix = True
    for i, turn in enumerate(doc["turns"]):
        if not isinstance(turn, dict):
            prefix = False
            continue
        turn.pop("_origin", None)
        previous = old[i] if i < len(old) and isinstance(old[i], dict) else None
        same = bool(previous and signature(previous) == signature(turn))
        prefix = prefix and same
        if i < limit and same and (prior or prefix):
            # Existing unversioned history stays unverified, including copied prefixes.
            if previous.get("_origin"):
                turn["_origin"] = previous["_origin"]
        else:
            turn["_origin"] = dict(branch=doc["id"], id=str(uuid4()), revision=revision)
