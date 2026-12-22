"""Exclusive options keyed by the parent feature in each installed rules edition."""
import json
from pathlib import Path

CHOICES = json.loads(Path(__file__).with_name("dnd_feature_choices.json").read_text(encoding="utf-8"))


TRAINING = json.loads(Path(__file__).with_name("dnd_training_choices.json").read_text(encoding="utf-8"))


def _training_rules():
    ranged = set(TRAINING["ranged"])
    for schema, parent in TRAINING["kensai"].items():
        weapons = TRAINING["kensai_weapons"]
        for title, names in [
            ("剑圣近战武器", [n for n in weapons if n not in ranged]),
            ("剑圣远程武器", [n for n in weapons if n in ranged]),
            ("书画之道", ["书法工具", "画家工具"]),
        ]:
            CHOICES[schema][parent + ":" + title] = {
                "title": title, "level": 3, "options": {name: [] for name in names},
            }
        CHOICES[schema][parent + ":extra"] = {
            "title": "额外剑圣武器", "level": 6, "slots": [6, 11, 17],
            "options": {name: [] for name in weapons},
        }
    revised = CHOICES["dnd-5e-2024"]
    for parent, name in TRAINING["mastery"].items():
        melee = name in ("野蛮人", "萨满祭司")
        slots = [1, 1, 1, 4, 10, 16] if name == "战士" else [1, 1, 4, 10] if melee else [1, 1]
        revised[parent + ":mastery"] = {
            "title": "武器精通", "level": 1, "slots": slots,
            "options": {f"{n} · {effect}": [] for n, effect in TRAINING["weapons"].items()
                        if not melee or n not in ranged},
        }
    revised[TRAINING["artificer"] + ":plans"] = {
        "title": "仿制魔法物品", "level": 2, "slots": [2] * 4,
        "options": {name: [] for name in TRAINING["plans"]},
    }


_training_rules()


def clean_feature_choices(schema, value):
    table = CHOICES.get(schema, {})
    if not isinstance(value, dict):
        return {}
    result = {}
    for key, name in value.items():
        rule = table.get(key)
        if not rule:
            continue
        if "slots" in rule and isinstance(name, list):
            result[key] = list(dict.fromkeys(
                n for n in name if isinstance(n, str) and n in rule["options"]
            ))
        elif "slots" not in rule and isinstance(name, str) and name in rule["options"]:
            result[key] = name
    return result


def feature_choices(schema, desired, managed, data, level):
    """Only narrow catalog grants. Custom and unrelated rows stay outside the filter."""
    table = CHOICES.get(schema)
    if not table:
        return desired
    choices = clean_feature_choices(schema, data.get("_feature_choices"))
    paths = dict(data.get("_spell_paths") or {})
    available = set(desired)
    owners = {
        row.get("_ref") for row in (data.get("klass"), data.get("subclass"))
        if isinstance(row, dict) and isinstance(row.get("_ref"), str)
    }
    hidden = set()
    groups = []
    for key, rule in table.items():
        parent = key.partition(":")[0]
        if rule["level"] > level or parent not in owners and parent not in available:
            continue
        # These are also spell-source branches. Keep older cards' selections
        # and drive both the feature grant and the spell picker from one choice.
        if rule["title"] in ("圣职", "原初职能") and not rule.get("owner"):
            selected = choices.get(key, paths.get(key))
            if selected in rule["options"]:
                choices[key] = paths[key] = selected
                data["_feature_choices"] = choices
                data["_spell_paths"] = paths
        selected = choices.get(key)
        options = rule["options"]
        group = {"key": key, **rule}
        if "slots" in rule:
            group["amount"] = sum(n <= level for n in rule["slots"])
            group["level"] = max(n for n in rule["slots"] if n <= level)
        if key.endswith(":plans"):
            group["options"] = {n: [] for n in options if TRAINING["plans"][n] <= level}
            # The pack lists four initial plans but no complete later count table.
            group["flexible"] = level > 2
            group["level"] = max(n for n in (2, 6, 10, 14) if n <= level)
        groups.append(group)
        for name, children in options.items():
            if name != selected:
                hidden.update(children)
    if groups:
        managed["feature_choices"] = groups
    else:
        managed.pop("feature_choices", None)
    return [ref for ref in desired if ref not in hidden]
