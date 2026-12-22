"""Fixed D&D feature spell tables. Manual and generated copies share one row."""
import json
from pathlib import Path

TABLES = json.loads(Path(__file__).with_name("dnd_spell_grants.json").read_text(encoding="utf-8"))


def spell_id(row):
    return row.get("_ref") or row.get("_customOf") if isinstance(row, dict) else None


def remember_removals(current, submitted):
    """Remember explicit deletion only, never a level or subclass change."""
    managed = current.get("_automatic_grants", {})
    active = managed.get("spell_providers", {})
    kept = {spell_id(row) for row in submitted or []}
    omitted = set(managed.get("omitted_spells", []))
    for ref, providers in active.items():
        for feature in providers:
            key = f"{feature}:{ref}"
            if ref in kept:
                omitted.discard(key)
            else:
                omitted.add(key)
    if omitted or "omitted_spells" in managed:
        managed["omitted_spells"] = sorted(omitted)


SOURCES = json.loads(Path(__file__).with_name("dnd_spell_sources.json").read_text(encoding="utf-8"))
FIELDS = {"klass": "class", "subclass": "subclass", "race": "race", "subrace": "subrace",
          "species": "race", "feats": "feat", "optional_features": "optionalfeature",
          "background": "background", "features": "classFeature"}


# Saved paths use labels, so only translate them within their original provider.
_PATH_RENAMES = {
    "5et-cn-35e51f010199991159de37f2": {"绝对中立": "中立"},
    "5et-cn-624f9d3f504b292755422d91": {"极地": "寒带"},
    "5et-cn-0cf42d9b41d94c6a87141a30": {
        "警戒龙纹": "守御龙纹", "守护龙纹": "哨戒龙纹", "探索龙纹": "探寻龙纹",
    },
}


def clean_spell_paths(schema, paths):
    result = {}
    sources = SOURCES.get(schema, {})
    for key, name in paths.items():
        if key not in sources or not isinstance(name, str):
            continue
        labels = {branch["label"] for branch in sources[key]["branches"]}
        if name not in labels:
            name = _PATH_RENAMES.get(key, {}).get(name)
        if name in labels:
            result[key] = name
    return result


def source_options(schema, data, level, max_slot):
    """Only grant an alternative after selection. Common benefits apply immediately."""
    paths = data.get("_spell_paths") or {}
    seen = set()
    for field, kind in FIELDS.items():
        picked = data.get(field)
        for row in picked if isinstance(picked, list) else [picked]:
            key = spell_id(row)
            source = SOURCES.get(schema, {}).get(key)
            if not source or (source["kind"] != kind and not (
                    field == "species" and source["kind"] == "subrace")):
                continue
            if key in seen:
                continue
            seen.add(key)
            branches = source["branches"]
            labels = [item["label"] for item in branches]
            choice = paths.get(key)
            selected = branches[0] if len(branches) == 1 else next(
                (item for item in branches if item["label"] == choice), None)

            def unlocked(gate):
                return max_slot() >= int(gate[1:]) if gate.startswith("s") else level >= int(gate)

            def active(branch):
                return [item for item in branch["fixed"] if unlocked(item[0])]

            def quotas(branch):
                counts = {}
                for gate, ranks, count, hint in branch["picks"]:
                    if not unlocked(gate):
                        continue
                    info = counts.setdefault(tuple(ranks), {"ranks": ranks, "count": 0, "hint": hint})
                    info["count"] += count
                return list(counts.values())

            if len(branches) > 1 and not any(active(b) or quotas(b) for b in branches):
                continue
            if selected:
                fixed = active(selected)
                picks = quotas(selected)
            else:
                fixed = [item for item in active(branches[0]) if all(
                    item in active(branch) for branch in branches[1:])]
                picks = [dict(item, hint="") for item in quotas(branches[0]) if all(
                    any(other["ranks"] == item["ranks"] and other["count"] == item["count"]
                        for other in quotas(branch)) for branch in branches[1:])]
            if fixed or picks or len(branches) > 1:
                yield key, source["name"], labels if len(labels) > 1 else [], picks, fixed


def reconcile_spells(schema, data, level, managed, max_slot=lambda: 0):
    tables = TABLES.get(schema)
    if not tables:
        return
    if isinstance(data.get("_spell_paths"), dict):
        data["_spell_paths"] = clean_spell_paths(schema, data["_spell_paths"])
    omitted = set(managed.get("omitted_spells", []))
    providers = {}
    sources = {}
    options = []
    covered = set()

    def grant(provider, ref, name, prepared):
        if f"{provider}:{ref}" not in omitted:
            sources[provider, ref] = (name, prepared)
            if provider not in providers.setdefault(ref, []):
                providers[ref].append(provider)

    for row in data.get("features") or []:
        feature = spell_id(row)
        if feature not in tables:
            continue
        table = tables[feature]
        for minimum, refs in table["levels"].items():
            if level >= int(minimum):
                for ref in refs:
                    covered.add(ref)
                    grant(feature, ref, table["name"], table["prepared"])

    for key, name, labels, picks, fixed in source_options(schema, data, level, max_slot):
        if name in ("圣职", "原初职能", "游侠感知") and (fixed or picks):
            name = (data.get("_spell_paths") or {}).get(key, name)
        if any(g["key"] == key and g["title"] in ("圣职", "原初职能")
               for g in managed.get("feature_choices", [])):
            labels = []
        if name == "魔法学徒" and schema.endswith("2024"):
            background = SOURCES[schema].get(spell_id(data.get("background")), {})
            if background.get("kind") == "background":
                granted = background["branches"][0]["label"] + "法术"
                labels = [label for label in labels if label != granted]
                if (data.get("_spell_paths") or {}).get(key) == granted:
                    picks = []
        if labels or picks:
            options.append({"key": key, "name": name, "paths": labels, "picks": picks})
        for _, ref, prepared in fixed:
            # The original feature table has a more specific label and deletion history.
            if ref in covered and SOURCES[schema][key]["kind"] == "subclass":
                continue
            grant(key, ref, name, prepared)
    if options:
        managed["spell_options"] = options
    else:
        managed.pop("spell_options", None)

    generated = set(managed.get("spells", []))
    if not providers and not generated and not managed.get("spell_providers"):
        return
    rows = []
    present = set()
    owned = []
    for row in data.get("spells") or []:
        ref = spell_id(row)
        if ref in generated and not row.get("_inline"):
            if ref not in providers:
                continue
            owned.append(ref)
        present.add(ref)
        rows.append(row)
    for ref in providers:
        if ref not in present:
            rows.append({"_ref": ref})
            owned.append(ref)

    spells = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        per = dict(row.get("_per") or {})
        per.pop("grantedBy", None)
        per.pop("alwaysPrepared", None)
        ref = spell_id(row)
        origins = [sources[key, ref] for key in providers.get(ref, [])]
        if origins:
            per["grantedBy"] = "、".join(dict.fromkeys(name for name, _ in origins))
            if any(prepared for _, prepared in origins):
                per["alwaysPrepared"] = True
        clean = dict(row)
        if per:
            clean["_per"] = per
        else:
            clean.pop("_per", None)
        spells.append(clean)
    data["spells"] = spells
    managed["spells"] = owned
    managed["spell_providers"] = providers
