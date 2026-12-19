"""Copy the installed Chinese 2014 sheet presentation to the server-wide 2024 sheet."""
import json
import re
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, "/app")
from backend.services.characters.class_options import with_class_options
from backend.services.characters.schema import validate_schema


def copy_layout(base, revised):
    fields = revised["fields"]
    aliases = dict(race="species", racial_traits="species_traits", inspiration="heroic_inspiration",
                   weapon_proficiencies="weapon_training", tool_proficiencies="tool_training")
    fields.setdefault("subrace", {"type": "text", "label": "亚种"})
    for stat in ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"):
        aliases[stat + "_racial"] = stat + "_bonus"
        score = revised["computed"][stat + "_score"]
        if stat + "_asi" not in score["formula"]:
            score["formula"] += " + " + stat + "_asi"
    for name, field in base["fields"].items():
        if name not in aliases and name != "armor_training":
            fields.setdefault(name, field)
    hp = fields["hp_max"]
    hp["default_from"] = hp["default_from"].replace("constitution - 10", "constitution + constitution_bonus + constitution_asi - 10")
    for key in ("equipment", "magic_items"):
        if "add_label" in base["fields"][key]:
            fields[key]["add_label"] = base["fields"][key]["add_label"]
    for prefix in ("", "mobile_"):
        html = base[prefix + "layout_html"]
        for old, new in aliases.items():
            html = html.replace(f'name="{old}"', f'name="{new}"')
        html = re.sub(r'<g-option field="armor_training" value="(\w+)" [^>]+/>',
                      lambda m: f'<g-field name="armor_{m[1].lower()}" label="" />', html)
        html = re.sub(r'<g-if test="max_prepared > 0">.*?</g-if>', '', html)
        html = html.replace('种族属性加值', '背景属性加值').replace('>种族</span><span', '>背景</span><span')
        html = html.replace('种族', '物种')
        missing = set(re.findall(r'(?:name|field)="(.*?)"', html)) - fields.keys() - revised["computed"].keys()
        assert not missing, missing
        revised[prefix + "layout_html"] = html
        revised[prefix + "styles"] = base[prefix + "styles"]
    return revised


if __name__ == "__main__":
    with sqlite3.connect("/data/grimoire.db") as db:
        db.execute("BEGIN IMMEDIATE")
        base, old = [row[0] for row in db.execute(
            "SELECT document FROM character_schemas WHERE user_id IS NULL AND schema_id IN "
            "('dnd-5e-2014','dnd-5e-2024') ORDER BY schema_id")]
        template = copy_layout(json.loads(base), json.loads(old))
        for doc in (template, with_class_options(template)):
            validated = validate_schema(doc, stored=True)
            for key in ("layout_ast", "mobile_layout_ast"):
                assert validated[key]
                print(key, re.findall(r'<g-tab title="([^"]+)"', doc[key.replace("_ast","_html")]))
        if "--apply" in sys.argv and json.loads(old) != template:
            backup = Path("/data/before-2024-layout-" + datetime.now().strftime("%Y%m%d%H%M%S") + ".json")
            backup.write_text(old)
            print(backup)
            db.execute("UPDATE character_schemas SET document=? WHERE user_id IS NULL AND schema_id=?",
                       (json.dumps(template, ensure_ascii=False), template["id"]))

