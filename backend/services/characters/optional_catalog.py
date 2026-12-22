from collections import Counter
import json
from pathlib import Path

from .profile_training import SHEET_IDS

FEATURE_TYPES = json.loads(Path(__file__).with_name("dnd_options.json").read_text(encoding="utf-8"))
# A blank specialization grants the option to the entire class.
OWNERS = {
    "AI": ("奇械师", ""),
    "EI": ("魔契师", ""),
    "PB": ("魔契师", ""),
    "MM": ("术士", ""),
    "ED": ("武僧", "四象宗"),
    "MV:B": ("战士", "战斗大师"),
    "AS": ("战士", "魔射手"),
    "RN": ("战士", "符文骑士"),
    "FS:F": ("战士", ""),
    "FS:B": ("吟游诗人", "剑舞学院"),
    "FS:P": ("圣武士", ""),
    "FS:R": ("游侠", ""),
}


def optional_catalog(schema_id, content_type, entries, filters):
    """Apply class filters before text search and paging, leaving custom options in All."""
    if schema_id not in SHEET_IDS:
        return entries, None

    family = filters.pop("upgrade_option", "")
    if family.startswith("FS:") and content_type == "feat" and schema_id == "dnd-5e-2024":
        # Revised styles are feats. The two class-specific alternatives have
        # separate categories, and legacy Swords bards retain a short list.
        entries = [
            entry for entry in entries
            if (entry.data or {}).get("category") in {"战斗风格", family}
            and (family != "FS:B" or entry.name in {"对决", "双武器战斗"})
        ]
        return entries, None

    if content_type != "rule" or filters.get("category") != "optionalfeature":
        return entries, None

    klass = filters.pop("option_class", "")
    subclass = filters.pop("option_subclass", "")
    classes = Counter()
    subclasses = Counter()
    common = 0
    selected = []
    for entry in entries:
        if (entry.data or {}).get("category") != "optionalfeature":
            continue
        types = FEATURE_TYPES.get(entry.entry_id, ())
        if family and family not in types:
            continue
        owners = {OWNERS[key] for key in types if key in OWNERS}
        classes.update({parent for parent, _ in owners})
        children = {child for parent, child in owners if parent == klass}
        if "" in children:
            common += 1
        else:
            subclasses.update(children)
        if not klass or (children and (not subclass or "" in children or subclass in children)):
            selected.append(entry)

    return selected, {
        "option_class": [{"value": key, "count": count} for key, count in sorted(classes.items())],
        "option_subclass": [
            {"value": key, "count": count + common} for key, count in sorted(subclasses.items())
        ],
    }
