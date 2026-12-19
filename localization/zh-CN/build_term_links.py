"""Extract reference hints from the pinned 5etools-cn snapshot without changing sheet data."""
import json
import sys
from pathlib import Path
from import_5etools import TAG, collect, entry_id, identity, plain

KINDS = {
    "spell": "spell", "condition": "condition", "creature": "bestiary_reference",
    "item": "item", "feat": "feat", "class": "class", "race": "race",
    "classFeature": "feature", "subclassFeature": "feature", "background": "background",
    "variantrule": "rule", "action": "rule", "optionalfeature": "rule",
    "status": "rule", "language": "rule", "sense": "rule",
}


def extract(row):
    text = json.dumps([row.get(k) for k in ("entries", "additionalEntries", "entriesHigherLevel",
                                            "trait", "action")], ensure_ascii=False)
    hints = {}
    for match in TAG.finditer(text):
        tag = match[1]
        if tag not in KINDS:
            continue
        parts = match[2].split("|")
        name = parts[0].split("#")[0].strip()
        display = plain(match[0]).strip()
        if not name or len(display) < 2 or (tag.endswith("Feature") and display != name):
            continue
        book = parts[1] if len(parts) > 1 and not tag.endswith("Feature") else ""
        hint = [KINDS[tag], name, book]
        if hint not in hints.setdefault(display, []):
            hints[display].append(hint)
    return hints


def build(data):
    result = {}
    for kind, rows in collect(data).items():
        for row in rows:
            if not row.get("name") or row.get("_copy"):
                continue
            record = {}
            if refs := extract(row):
                record["_refs"] = refs
            if kind == "subclassFeature":
                record["_subclass"] = row.get("subclassShortName")
            if record:
                result[entry_id(kind, row)] = record
            if kind in ("race", "subrace"):
                for index, trait in enumerate(row.get("entries", [])):
                    if isinstance(trait, dict) and trait.get("name") and (refs := extract(trait)):
                        key = f"{identity(row)}:{trait.get('ENG_name', trait['name'])}:{index}"
                        result[entry_id("trait", dict(row, ENG_name=key))] = {"_refs": refs}
    return result


if __name__ == "__main__":
    links = build(Path(sys.argv[1]))
    Path(sys.argv[2]).write_text(json.dumps(links, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    print(len(links))
