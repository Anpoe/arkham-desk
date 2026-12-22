"""Compile additionalSpells from the same 5etools-cn snapshot as import_5etools.

Arguments: data directory and JSON rows of installed catalog metadata
[schema_id, entry_id, content_type, name, book, level]. No character data.
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

from import_5etools import collect, entry_id, SCHOOL


def leaves(value):
    if isinstance(value, list):
        for item in value:
            yield from leaves(item)
    elif isinstance(value, dict) and "choose" not in value:
        for item in value.values():
            yield from leaves(item)
    else:
        yield value


def bare(name):
    return re.split(r"[|#]", name)[0].strip()


def choice(item, spells):
    rule = item["choose"]
    if isinstance(rule, dict):
        names = [bare(v) for v in rule["from"]]
        ranks = sorted({spells[n][1] for n in names if n in spells})
        return [ranks, rule.get("count", 1), "、".join(names)]
    parts = dict(p.split("=", 1) for p in rule.lower().split("|") if "=" in p)
    ranks = [int(n) for n in parts.get("level", "").split(";") if n.isdigit()]
    hints = []
    if "class" in parts:
        hints.append(parts["class"].replace("cleric", "牧师").replace("druid", "德鲁伊").replace(";", "、"))
    if "school" in parts:
        hints.append("、".join(SCHOOL.get(n.upper(), n) for n in parts["school"].split(";")))
    if "components & miscellaneous" in parts:
        hints.append("仪式")
    if "spell attack" in parts:
        hints.append("法术攻击")
    return [ranks, item.get("count", 1), " · ".join(hints)]


def build(rows, catalog, schema):
    installed = {ref for sc, ref, *_ in catalog if sc == schema}
    starts = {ref: level for sc, ref, kind, _, _, level in catalog if sc == schema and kind == "subclass"}
    spells = {name: (ref, level) for sc, ref, kind, name, _, level in catalog
              if sc == schema and kind == "spell"}
    # Use the explicit book in a 5etools spell reference before falling back
    # to a reprint. In particular, WoW and XPHB both translate to 冰风暴.
    by_book = {}
    core = "xphb" if schema.endswith("2024") else "phb"
    for row in rows["spell"]:
        ref = entry_id("spell", row)
        if ref not in installed:
            continue
        book = row["source"].casefold()
        by_book[row["name"], book] = ref
        if book == core:
            spells[row["name"]] = (ref, row["level"])
    if schema.endswith("2024"):
        for row in rows["spell"]:
            for target in row.get("reprintedAs") or []:
                if isinstance(target, str) and bare(target) in spells:
                    spells.setdefault(row["name"], spells[bare(target)])
    result = {}
    for kind in ("class", "subclass", "race", "subrace", "feat", "optionalfeature"):
        for row in rows[kind]:
            ref = entry_id(kind, row)
            if ref not in installed or not row.get("additionalSpells"):
                continue
            # The bard class's Magical Secrets already consume known spells.
            if kind == "class" and row["name"] == "吟游诗人":
                continue
            name = row["name"]
            if kind == "class":
                name += "特性"
            if ref == "5et-cn-cf05dd408507e5308b6d1634":
                name = "高等精灵"
            branches = []
            for route in row["additionalSpells"]:
                fixed, picks = [], []
                for mode in ("known", "prepared", "innate"):  # Expanded lists are not grants.
                    for minimum, group in route.get(mode, {}).items():
                        gate = str(1 if minimum == "_" else minimum)
                        if kind == "subclass" and gate.isdigit():
                            gate = str(max(starts.get(ref) or 1, 3 if schema.endswith("2024") else 1, int(gate)))
                        for item in leaves(group):
                            if isinstance(item, dict) and "choose" in item:
                                picks.append([gate, *choice(item, spells)])
                            elif isinstance(item, str) and bare(item) in spells:
                                book = item.partition("|")[2].split("|")[0].split("#")[0].casefold()
                                target = by_book.get((bare(item), book), spells[bare(item)][0])
                                fixed.append([gate, target, mode == "prepared"])
                            elif item:
                                print("Unresolved:", schema, name, item, file=sys.stderr)
                if not fixed and not picks:
                    continue
                title = route.get("name") or "、".join(bare(s) for s in leaves(route.get("known") or route.get("innate")) if isinstance(s, str))
                branches.append({"label": title or str(len(branches)+1), "fixed": fixed, "picks": picks})
            if branches:
                result[ref] = {"name": name, "kind": kind, "branches": branches}
    # Some class options are represented as text, not additionalSpells.
    for row in rows["classFeature"]:
        ref = entry_id("classFeature", row)
        if ref not in installed:
            continue
        name = row["name"]
        if name.startswith("玄奥秘法") and row.get("className") == "魔契师":
            rank = (row["level"] + 1) // 2
            branches = [dict(label=name, fixed=[], picks=[[str(row["level"]),[rank],1,"魔契师"]])]
            name = "玄奥秘法"
        elif name in ("圣职", "原初职能") and schema.endswith("2024"):
            first, second = ("奇术使", "保护者") if name == "圣职" else ("术师", "卫士")
            branches = [dict(label=first, fixed=[], picks=[["1",[0],1,row["className"]]]),
                        dict(label=second, fixed=[], picks=[])]
        elif name == "原始意识" and row["className"] == "游侠":
            refs = [(3,"动物交谈"),(5,"野兽感官"),(9,"植物交谈"),(13,"生物定位术"),(17,"问道自然")]
            branches = [dict(label=name, fixed=[[str(n), spells[spell][0],False] for n,spell in refs],picks=[]),
                        dict(label="原初意识", fixed=[], picks=[])]
            name = "游侠感知"
        else:
            continue
        result[ref] = dict(kind="classFeature", name=name, branches=branches)
    if schema.endswith("2024"):
        for row in rows["background"]:
            ref = entry_id("background", row)
            if ref not in installed:
                continue
            for group in row.get("feats", []):
                if len(group) != 1:
                    continue
                tag = next(iter(group)).split("|")[0]
                if not tag.startswith("魔法学徒；"):
                    continue
                school = tag.split("；")[1]
                result[ref] = {"name": "魔法学徒（"+school+"）", "kind": "background",
                               "branches": [{"label": school, "fixed": [],
                                             "picks": [["1",[0],2,school],["1",[1],1,school]]}]}
    return result


if __name__ == "__main__":
    rows = collect(Path(sys.argv[1]))
    catalog = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8-sig"))
    out = {}
    for schema in ("dnd-5e-2014", "dnd-5e-2024"):
        out[schema] = build(rows, catalog, schema)
        print(schema, Counter(v["kind"] for v in out[schema].values()))
    target = Path(__file__).resolve().parents[2] / "backend/services/characters/dnd_spell_sources.json"
    target.write_text(json.dumps(out, ensure_ascii=False, sort_keys=True, separators=(",", ":"))+"\n", encoding="utf-8")
