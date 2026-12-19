"""Update only the installed Chinese COC 7e template, retaining existing card values."""
import json
import re
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, "/app")
from backend.services.characters.schema import validate_schema


def update(doc):
    for key, label in (("native_language", "母语"), ("era", "时代")):
        doc["fields"].setdefault(key, {"type": "text", "label": label})
    for key in ("layout_html", "mobile_layout_html"):
        html = doc[key]
        if 'name="native_language"' in html:
            continue
        player = re.search(r'<div class="line[^"]*"><g-field name="player".*?</div>', html)[0]
        additions = ''.join(
            f'\n      <div class="line"><g-field name="{name}" label="" /><span class="tiny">{label}</span></div>'
            for name, label in (("native_language", "母语"), ("era", "时代"))
        )
        html = html.replace(player, player + additions)
        html, count = re.subn(r'<g-tab title="笔记">\s*<section [^>]*>(?:<h3[^>]*>笔记</h3>)?<g-field name="notes" label="" /></section>\s*</g-tab>', '', html)
        assert count == 1
        story = re.search(r'<section class="box"><h3 class="box-heading">我的故事</h3><g-field name="my_story" label="" /></section>', html)[0]
        if key == "mobile_layout_html":
            html = html.replace('<g-portrait class="investigator-portrait" />', '')
        html = html.replace(story, '<div class="coc-biography"><g-portrait class="appearance-art coc-art" />' + story + '</div>')
        doc[key] = html


if __name__ == "__main__":
    with sqlite3.connect("/data/grimoire.db") as db:
        db.execute("BEGIN IMMEDIATE")
        where = " WHERE user_id IS NULL AND schema_id='call-of-cthulhu-7e'"
        old, = db.execute("SELECT document FROM character_schemas" + where).fetchone()
        doc = json.loads(old)
        update(doc)
        for key in ("layout_html", "mobile_layout_html"):
            html = doc[key]
            if 'class="coc-bio-text"' in html:
                continue
            description = re.search(r'<section class="box"><h3 class="box-heading">个人描述</h3><g-field name="personal_description" label="" /></section>', html)[0]
            portrait = '<g-portrait class="appearance-art coc-art" />'
            end = '<g-field name="my_story" label="" /></section>'
            assert html.count(portrait) == html.count(end) == html.count(description) == 1
            html = html.replace(description, "").replace(portrait, f'<section class="box coc-art-panel">{portrait}</section><div class="coc-bio-text">')
            doc[key] = html.replace(end, end + description + '</div>')
        validated = validate_schema(doc, stored=True)
        for key in ("layout_ast", "mobile_layout_ast"):
            assert validated[key]
            print(key, re.findall(r'<g-tab title="([^"]+)"', doc[key.replace("_ast","_html")]))
        if "--apply" in sys.argv and doc != json.loads(old):
            backup = Path("/data/before-coc-layout-" + datetime.now().strftime("%Y%m%d%H%M%S") + ".json")
            backup.write_text(old)
            print(backup)
            db.execute("UPDATE character_schemas SET document=?" + where, (json.dumps(doc, ensure_ascii=False),))
