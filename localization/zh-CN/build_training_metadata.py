"""Build the fixed training metadata from the same pinned data as the content packs."""

import argparse
from pathlib import Path

from import_5etools import entry_id, identity, indexed, plain, read, write

# Source revision: 5cc0bbe2c2b241a334e731af4448bdba2168e8bd.


ARMOR = {"light": "Light", "medium": "Medium", "heavy": "Heavy", "shield": "Shields"}
TOOL_CHOICES = {
    "any": "工具",
    "anyArtisansTool": "工匠工具",
    "anyGamingSet": "游戏套组",
    "anyMusicalInstrument": "乐器",
}


def fixed_groups(groups):
    if not groups:
        return []
    fixed = {name for name, picked in groups[0].items() if picked is True}
    return sorted(name for name in fixed if all(group.get(name) is True for group in groups))


def choice_count(groups):
    counts = [
        sum(value for key, value in group.items() if key.startswith("any") and type(value) is int)
        + (group["choose"].get("count", 1) if isinstance(group.get("choose"), dict) else 0)
        for group in groups
    ]
    return min(counts, default=0)


def metadata(row, names):
    starting = row.get("startingProficiencies") or {}
    weapons = row.get("weaponProficiencies") or starting.get("weaponProficiencies") or []
    tools = row.get("toolProficiencies") or starting.get("toolProficiencies") or []
    armor = row.get("armorProficiencies") or starting.get("armorProficiencies") or []
    languages = row.get("languageProficiencies") or []

    def named(key):
        return names.get(key.split("|")[0].casefold(), key.split("|")[0])

    weapon_names = [
        plain(item) for item in starting.get("weapons", []) if isinstance(item, str)
    ] or [named(key) for key in fixed_groups(weapons)]
    tool_names = [named(key) for key in fixed_groups(tools)]
    if tools:
        choices = choice_count(tools)
        if choices:
            kinds = list(
                dict.fromkeys(
                    TOOL_CHOICES[k] for group in tools for k in group if k in TOOL_CHOICES
                )
            )
            tool_names.append(
                f"自选 {choices} 项" + ("（" + "／".join(kinds) + "）" if kinds else "")
            )
    armor_values = fixed_groups(armor) or [
        x for x in starting.get("armor", []) if isinstance(x, str)
    ]
    linked = {
        "weapon_proficiencies": "、".join(dict.fromkeys(weapon_names)),
        "tool_proficiencies": "、".join(tool_names),
        "armor_training": [value for key, value in ARMOR.items() if key in armor_values],
        "languages": "、".join(named(key) for key in fixed_groups(languages) if key != "other"),
        "language_choices": choice_count(languages),
    }
    return {key: value for key, value in linked.items() if value}


def build(data):
    names = {}
    for file, kind in (
        ("items-base.json", "baseitem"),
        ("items.json", "item"),
        ("languages.json", "language"),
    ):
        for row in read(data / file).get(kind, []):
            if row.get("name"):
                names[identity(row)] = row["name"]
                names[row["name"].casefold()] = row["name"]
    classes = [row for document in indexed(data, "class") for row in document.get("class", [])]
    races = read(data / "races.json")
    results = {}
    for kind, rows in (
        ("class", classes),
        ("background", read(data / "backgrounds.json").get("background", [])),
        ("race", races.get("race", [])),
        ("subrace", races.get("subrace", [])),
    ):
        for row in rows:
            if not row.get("name") or row.get("_copy"):
                continue
            info = metadata(row, names)
            if info:
                results[entry_id(kind, row)] = info
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    write(args.output, build(args.data))
