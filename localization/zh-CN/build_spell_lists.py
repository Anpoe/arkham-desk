"""Build class indexes from installed spell metadata and the pinned 5etools-cn lookup.

Source: https://github.com/tjliqy/5etools-cn/tree/5cc0bbe2c2b241a334e731af4448bdba2168e8bd
See README.md for attribution and licensing. Pass data/generated/gendata-spell-source-lookup.json
and a JSON array of [schema_id, entry_id, name, _tags[0], level] from content_entries.
"""
import json
import sys
from pathlib import Path

lookup, rows = [json.loads(Path(path).read_text(encoding="utf-8-sig")) for path in sys.argv[1:]]
index = {}
membership = {}
for schema, key, name, book, level in rows:
    if level is None or not key.startswith("5et-cn-"):
        continue
    revised = schema == "dnd-5e-2024"
    sources = ("XPHB", "EFA") if revised else ("PHB", "TCE")
    spell = lookup[book.lower()][name.lower()]
    for kind in ("class", "classVariant"):
        for source in sources:
            for klass in spell.get(kind, {}).get(source, {}):
                by_id = membership.setdefault(schema, {}).setdefault(key, [])
                if klass not in by_id:
                    by_id.append(klass)
                if not level:
                    continue
                if klass not in ("牧师", "德鲁伊", "圣武士", "奇械师") and not (revised and klass == "游侠"):
                    continue
                ids = index.setdefault(schema, {}).setdefault(klass, {}).setdefault(level, [])
                if key not in ids:
                    ids.append(key)
for classes in index.values():
    for levels in classes.values():
        for ids in levels.values():
            ids.sort()
target = Path(__file__).resolve().parents[2] / "frontend/src/components/characters/spellLists.json"
target.write_text(json.dumps(index, ensure_ascii=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")

target.with_name("spellMembership.json").write_text(
    json.dumps(membership, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n", encoding="utf-8"
)
