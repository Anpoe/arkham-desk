"""Read the original's edit chain without loading application configuration."""

import hashlib
import json


def checksum(body):
    return hashlib.sha256(body.encode()).hexdigest()


def entries(raw):
    doc = json.loads(raw)
    result = {}
    for item in doc.get("entries", []):
        key = item["id"]
        if not key or key in result:
            raise ValueError("Ambiguous entry")
        result[key] = (item.get("kind"), item.get("storyKey"))
    return result


def compatible(old, new):
    before, after = json.loads(old), json.loads(new)
    return (
        before["id"] == after["id"]
        and before.get("storyId") == after.get("storyId")
        and entries(old).items() <= entries(new).items()
    )


def verified(store, owner, key, body, pin, revision=0):
    """Verify each historical body against the next edit and the live original."""
    head = store.execute("select rev from revisions where owner=?", (owner,)).fetchone()
    if not head or head[0] < revision:
        return False
    current = checksum(body)
    if pin == current:
        return True
    if not store.execute(
        "select 1 from sqlite_master where type='table' and name='module_history'"
    ).fetchone():
        return False
    limit = head[0] + 1
    for number, previous, following in store.execute(
        "select rev,body,following from module_history where owner=? and id=? order by rev desc",
        (owner, key),
    ):
        if (
            number <= revision
            or number >= limit
            or following != current
            or not compatible(previous, body)
        ):
            return False
        current, body, limit = checksum(previous), previous, number
        if current == pin:
            return True
    return False


def record(store, owner, key, revision, body, pins):
    previous = store.execute(
        "select body from library where owner=? and kind='modules' and id=?", (owner, key)
    ).fetchone()
    if (
        not previous
        or not compatible(previous[0], body)
        or not all(verified(store, owner, key, previous[0], pin, rev) for pin, rev in pins)
    ):
        raise ValueError("Unverified revision")
    if previous[0] == body:
        return
    store.execute("""create table if not exists module_history(
        owner TEXT,id TEXT,rev INTEGER,body TEXT NOT NULL,following TEXT NOT NULL,primary key(owner,id,rev))""")
    store.execute(
        "insert into module_history values(?,?,?,?,?)",
        (owner, key, revision + 1, previous[0], checksum(body)),
    )


def documents(store):
    for (body,) in store.execute("select body from library"):
        yield body
    if store.execute(
        "select 1 from sqlite_master where type='table' and name='module_history'"
    ).fetchone():
        for (body,) in store.execute("select body from module_history"):
            yield body


def references(store, *values):
    def strings(value):
        if isinstance(value, dict):
            for key, item in value.items():
                yield key
                yield from strings(item)
        elif isinstance(value, list):
            for item in value:
                yield from strings(item)
        elif isinstance(value, str):
            yield value

    def clean(text):
        return text.replace(chr(92), "/").casefold()

    keys = [clean(s) for s in values if s]
    return any(
        key in clean(text)
        for raw in documents(store)
        for text in strings(json.loads(raw))
        for key in keys
    )
