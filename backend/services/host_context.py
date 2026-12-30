"""Bounded, branch-local module material for the dedicated narrator."""
import json


FIELDS = ("name", "kind", "text", "secret", "numbers", "goal", "disclosure",
          "appearance", "identity", "when", "order")


def entries(module):
    return [dict(index=i, **{k: row[k] for k in FIELDS if k in row})
            for i, row in enumerate(module.get("entries", []), 1)]


def scene_context(module, scene):
    rows = module.get("entries", [])
    scenes = [(i, e) for i, e in enumerate(rows, 1) if e.get("kind") == "场景"]
    active = [(i, e) for i, e in scenes if e.get("name") == scene]
    if not active and scene in ("", "序章") and scenes:
        active = [min(scenes, key=lambda pair: pair[1]["order"]
                      if type(pair[1].get("order")) in (int, float) else float("inf"))]
    if len(active) != 1:
        return {"matches": [i for i, _ in active[:12]], "cast": []}
    number, current = active[0]
    cast = []
    for index, person in enumerate(rows, 1):
        if person.get("kind") not in ("人物", "怪物", "NPC"):
            continue
        labels = []
        for source, target in ((current, person), (person, current)):
            if target.get("id"):
                labels.extend(str(link.get("label") or "关联")[:40] for link in source.get("links") or []
                              if isinstance(link, dict) and link.get("to") == target["id"])
        if labels:
            cast.append(dict(index=index, name=str(person.get("name", ""))[:80], links=labels[:3]))
    return dict(index=number, name=str(current.get("name", ""))[:120], cast=cast[:24],
                moreCast=len(cast) > 24)


def attach(data, records):
    scene = data["sceneContext"]
    related = {p["index"] for p in scene["cast"]}
    budget = min(24000, 38000 - len(json.dumps(data, ensure_ascii=False)))
    data["entries"] = []
    for entry in sorted(records, key=lambda e: (e["index"] != scene.get("index"),
                                                 e["index"] not in related)):
        size = len(json.dumps(entry, ensure_ascii=False)) + 2
        if size <= budget:
            data["entries"].append(entry)
            budget -= size
    data["entriesPartial"] = len(data["entries"]) != len(records)
    data["entryCount"] = len(records)
