"""Build fixed level grants from the installed Chinese catalog (read-only)."""
import json
import re
import sqlite3
import sys

db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
grants = {}
for edition in ("dnd-5e-2014", "dnd-5e-2024"):
    query = """SELECT entry_id,name,data FROM content_entries
               WHERE schema_id=? AND content_type=? AND entry_id LIKE '5et-cn-%'
               ORDER BY entry_id"""
    spells = {}
    for ref, name, data in db.execute(query, (edition, "spell")):
        spells[name] = ref if name not in spells else None
    features = grants[edition] = {}
    for ref, name, data in db.execute(query, (edition, "feature")):
        entry = json.loads(data)
        text = entry.get("description", "")
        tables = re.split(r"^\S+等级 \| (?:准备|结社)?法术\s*$", text, flags=re.M)
        # Multiple terrain tables and phase choices need a player decision.
        if len(tables) != 2 or name == "原始意识":
            continue
        levels = {}
        for line in tables[1].strip().splitlines():
            row = re.fullmatch(r"(\d+)(?:环|级|st|nd|rd|th)?\s*\|\s*([^|]+)", line)
            if not row:
                break
            ids = []
            for spell in re.split(r"[,，、]", row[2]):
                key = spell.strip().rstrip("*")
                if spells.get(key):
                    ids.append(spells[key])
                else:
                    print(edition, name, key, file=sys.stderr)
            if ids:
                levels[row[1]] = ids
        if levels:
            prepared = edition.endswith("2024") or entry.get("class") in ("牧师", "德鲁伊", "圣武士", "奇械师")
            features[ref] = dict(name=name, prepared=prepared, levels=levels)
print(json.dumps(grants, ensure_ascii=False, indent=2))

