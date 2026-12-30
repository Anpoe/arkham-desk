"""Read through live links only. A label is never an identity."""

from collections import Counter
import json
import re
import sqlite3

from ...models.hosting import HostDetail, HostObject, HostSource, HostOrigin
from ...module_history import checksum, verified, entries
from ..library_fs.constants import LibraryFSError
from ..library_fs.protection import reserve
from .preparation_types import Candidate, PrepObject, SourceKey

KINDS = {"地点": "place", "人物": "person", "场景": "scene"}


def name_key(kind: str, label: str) -> tuple[str, str]:
    """A possible name collision in one campaign, never an identity."""
    return kind, label.strip().casefold()


def attitude(text):
    matches = re.findall(
        r"^[ \t]*(?:【态度与性格】|(?:态度|Attitude)[ \t]*[:：])[ \t]*(.*)$", text, re.I | re.M
    )
    return matches[0].strip() if len(matches) == 1 else ""


def module_candidates(db, owner, link, bindings):
    mid = link.module_id
    origin = db.get(HostOrigin, (link.campaign_id, "module", mid))
    if not origin or not origin.active or link.digest != origin.digest:
        return []
    store = reserve(db)
    row = store.execute(
        "select body from library where owner=? and kind='modules' and id=?", (owner, mid)
    ).fetchone()
    if not row or not verified(store, owner, mid, row[0], link.digest, link.revision):
        return []
    raw = row[0]
    doc = json.loads(raw)
    entries(raw)  # reject ambiguous entry ids
    if doc.get("id") != mid:
        return []
    digest = checksum(raw)
    result = []
    for e in doc.get("entries", []):
        kind = KINDS.get(e.get("kind"))
        label = e.get("name")
        key = e["id"]
        if (
            not kind
            or not isinstance(label, str)
            or not label.strip()
            or not isinstance(key, str)
            or len(key) > 128
        ):
            continue
        binding = bindings.get((mid, key))
        if binding and not verified(store, owner, mid, raw, binding.digest):
            continue
        result.append(
            Candidate(
                source=SourceKey(module_id=mid, entry_id=key, digest=digest),
                module_title=doc.get("title") or mid,
                kind=kind,
                label=label,
                identity=e.get("identity") or "",
                attitude=attitude(e.get("text") or "") if kind == "person" else "",
                object_id=binding.id if binding else None,
                ambiguous=False,
            )
        )
    return result


def catalog(db, owner, cid, include_sources=True):
    details = {d.id: d for d in db.query(HostDetail).filter_by(campaign_id=cid)}
    bindings = {(d.module_id, d.entry_id): d for d in details.values() if d.module_id}
    candidates = []
    if include_sources:
        for link in db.query(HostSource).filter_by(campaign_id=cid).order_by(HostSource.module_id):
            try:
                candidates.extend(module_candidates(db, owner, link, bindings))
            except (LibraryFSError, sqlite3.Error, ValueError, KeyError, TypeError, AttributeError):
                # Unavailable or malformed originals never invalidate independent notes.
                continue
    by_id = {c.object_id: c for c in candidates if c.object_id}
    objects = {}
    for obj in db.query(HostObject).filter_by(campaign_id=cid).order_by(HostObject.id):
        d = details.get(obj.id)
        c = by_id.get(obj.id)
        source = None
        if d and d.module_id:
            source = SourceKey(module_id=d.module_id, entry_id=d.entry_id, digest=d.digest)
        override = d.override if d else None
        objects[obj.id] = PrepObject(
            id=obj.id,
            label=c.label if c else obj.label,
            kind=obj.kind,
            parent=obj.parent,
            revision=obj.revision,
            source=c.source if c else source,
            status="linked" if c else "unavailable" if source else "local",
            attitude=override or (c.attitude if c else ""),
            override=override,
            original_attitude=c.attitude if c else None,
            original_label=c.label if c else None,
            conflict=bool(c and override and c.attitude != d.baseline and c.attitude != override),
        )
    counts = Counter(name_key(c.kind, c.label) for c in candidates)
    counts.update(name_key(x.kind, x.label) for x in objects.values() if x.id not in by_id)
    for c in candidates:
        c.ambiguous = counts[name_key(c.kind, c.label)] > 1
    return objects, candidates
