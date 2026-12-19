"""Validate and install generated 5etools packs in the Grimoire container."""

import argparse
from contextlib import closing
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sqlite3

from backend.config.db import get_db, init_database
from backend.services.characters import packs
from backend.services.characters.schema import compute_values, validate_schema
from backend.services.characters.user_schemas import server_schema_row


SCHEMAS = ('dnd-5e-2014', 'dnd-5e-2024')
TARGET = re.compile(r'5etools-cn-(?:2014|2024)-[a-z0-9-]+')


def arrange_story_panels(document):
    if document['id'] != 'dnd-5e-2014':
        return
    layout = document['layout_html']
    story = re.search(r'<section class="box">\s*<g-field name="backstory"[^>]*>\s*<h3[^>]*>[^<]*</h3>\s*</section>', layout)
    allies = re.search(r'<section class="box">\s*<div class="allies">.*?</section>', layout, re.S)
    if story and allies and story.start() < layout.find('class="p2-right"') < allies.start():
        document['layout_html'] = (layout[:story.start()] + allies.group()
                                   + layout[story.end():allies.start()] + story.group()
                                   + layout[allies.end():])
    rule = '.p2-left .allies { grid-template-columns: minmax(0, 1fr); }'
    if rule not in document['styles']:
        document['styles'] += '\n' + rule + '\n.p2-left .symbol { width: 100%; max-width: 220px; box-sizing: border-box; justify-self: center; }\n'


    compact_story_panels(document)


def compact_story_panels(document):
    for view in ('layout_html', 'mobile_layout_html'):
        layout = re.sub(
            r'<section class="box">\s*((?:<div class="allies">\s*)?<g-field name="allies"'
            r'(?:(?!</section>).)*?)\s*<h3 class="box-caption">([^<]+)</h3>\s*</section>',
            r'<details class="extras box"><summary>\2</summary>\1</details>',
            document[view], flags=re.S)
        # Remove only the standalone notes panel/tab, keeping the stored field.
        document[view] = re.sub(
            r'<details class="extras box"(?: open)?>\s*<summary>[^<]+</summary>\s*'
            r'<g-field name="notes" label="" />\s*</details>'
            r'|<g-tab title="[^"]+">\s*<section class="box">\s*'
            r'<g-field name="notes" label="" />\s*</section>\s*</g-tab>',
            '', layout)


def progression_schema(document):
    for definition in document['fields'].values():
        if definition.get('type') == 'textarea':
            definition['auto_height'] = True
    for view in ('layout_html', 'mobile_layout_html'):
        document[view] = re.sub(
            r'<div class="name-box box">\s*<g-(?:field|value) name="hero_name"[^>]*>\s*<span class="tiny">角色姓名</span>\s*</div>',
            '', document[view])
    responsive = """
/* Content-sized character sheet panels. */
.box { align-self: start; box-sizing: border-box; width: 100%; }
.topbar { grid-template-columns: minmax(0, 1fr); align-items: start; }
.identity, .combat, .dice-row, .pair, .pills, .slots { align-items: start; }
.name-box { align-self: start; }
.page-one, .page-two {
  display: grid;
  gap: 10px;
  align-items: start;
}
.sheet-2014 .page-one { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.page-two { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); }
.page-one .col-left, .page-one .col-mid, .page-one .col-right,
.page-one .left-top, .page-one .checks,
.page-two .p2-left, .page-two .p2-right, .page-two .p2-main, .page-two .p2-side {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  align-items: stretch;
}
.page-one .col-right { grid-column: auto; }
.page-one .abilities {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.combat, .dice-row, .pair { align-items: stretch; margin-bottom: 10px; }
.combat > .box, .dice-row > .box, .pair > .box {
  align-self: stretch;
  margin-bottom: 0;
}
.appearance-art:not(.gc-portrait-empty) {
  aspect-ratio: auto;
  max-height: none;
  height: auto;
  max-width: 360px;
  margin: 0 auto;
}
.appearance-art .gc-portrait-open { height: auto; }
.appearance-art img {
  height: auto !important;
  object-fit: contain !important;
}
@media (max-width: 950px) {
  .sheet-2014 .page-one, .page-two { grid-template-columns: minmax(0, 1fr); }
}
"""
    for style in ('styles', 'mobile_styles'):
        document[style] = document[style].split('/* Content-sized character sheet panels. */')[0] + responsive
    document['fields']['features']['group_features'] = True
    for layout in ('layout_html', 'mobile_layout_html'):
        source = document[layout]
        if document['id'].endswith('2014'):
            pattern = r'<section class="box">\s*<span class="tiny">职业、子职业与背景</span>.*?<h3 class="box-caption">特性与特质</h3>\s*</section>'
            replacement = ''.join(
                f'<section class="box"><g-field name="{field}" label="" />'
                f'<h3 class="box-caption">{label}</h3></section>'
                for field, label in [('features', '职业与子职业特性'), ('racial_traits', '种族特质'), ('feats', '专长')]
            )
            source = re.sub(pattern, lambda match: replacement, source, flags=re.DOTALL)
        else:
            source = source.replace('>职业特性</h3>', '>职业与子职业特性</h3>')
        document[layout] = source
    document['automatic_grants'] = {
        'features': [{'field': 'klass', 'by_level': True}, {'field': 'subclass', 'by_level': True}],
        'racial_traits' if document['id'].endswith('2014') else 'species_traits':
            [{'field': f, 'property': 'trait_ids'} for f in ('race', 'subrace', 'species') if f in document['fields']],
    }
    for kind in ('feature', 'trait', 'feat'):
        document['content_types'][kind]['compact_display'] = ''
    for definition in document['content_types'].values():
        definition['fields']['source_book'] = {'type': 'text', 'label': '来源书籍'}
        facets = definition.setdefault('filter_fields', [])
        if 'source_book' not in facets:
            facets.append('source_book')
    for kind, label, ref in (('class', '职业', 'klass'), ('subclass', '子职业', 'subclass')):
        fields = document['content_types'][kind]['fields']
        for level in range(1, 21):
            fields[f'progression_{level}'] = {'type': 'textarea', 'label': f'{level} 级可用{label}特性'}
            fields[f'grants_{level}'] = {'type': 'text', 'label': f'{level} 级特性引用'}
        fields['grants_all'] = {'type': 'text', 'label': '全部特性引用'}
        value = f'cn_{kind}_progression'
        document['computed'][value] = {
            'label': f'已解锁的{label}特性',
            'formula': f"ref({ref}, concat('progression_', min(20, max(1, level))))",
        }
        for layout in ('layout_html', 'mobile_layout_html'):
            panel = (f'<g-if test="{value} != \'\'"><details><summary>已解锁的{label}特性</summary>'
                     f'<g-value name="{value}" markdown /></details></g-if>')
            document[layout] = document[layout].replace(panel, '')
    arrange_story_panels(document)
    return document


def check_progression(document):
    entry = {'progression_1': '一阶', 'progression_3': '一阶；三阶', 'caster_type': 'full', 'caster_from_level': 1}
    for level, features in ((1, '一阶'), (3, '一阶；三阶')):
        state = {'level': level, 'klass': {'_ref': 'example'}, 'caster_level': level}
        computed = compute_values(document, state, entries={'example': entry})
        if computed['cn_class_progression'] != features:
            raise ValueError(f"Level {level} feature progression failed for {document['id']}")


def install(source, apply, replace_set):
    init_database()
    root = Path(packs.CONTENT_DIR)
    directories = [p for p in sorted(source.iterdir()) if p.is_dir()]
    if not directories or any(not TARGET.fullmatch(p.name) for p in directories):
        raise ValueError('Use the unmodified directory generated by import_5etools.py')
    if apply and source.stat().st_dev != root.stat().st_dev:
        raise ValueError('Place the staging folder beside character-content inside the data volume')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f')
    moved = []
    backup = None
    if apply:
        backup = root.parent / f'before-5etools-{stamp}.db'
        with closing(sqlite3.connect(root.parent / 'grimoire.db')) as original, closing(sqlite3.connect(backup)) as copy:
            original.backup(copy)
        print(f'Saved database backup: {backup}', flush=True)
    with closing(get_db()) as sessions:
        db = next(sessions)
        counts = {}
        try:
            schemas = {}
            for schema_id in SCHEMAS:
                row = server_schema_row(db, schema_id)
                if row is None:
                    raise ValueError(f'Missing server-wide sheet {schema_id}')
                document = progression_schema(json.loads(json.dumps(row.document)))
                schemas[schema_id] = validate_schema(document)
                check_progression(schemas[schema_id])
                row.document = document

            for directory in directories:
                meta = json.loads((directory / '_meta.json').read_text(encoding='utf-8'))
                if meta['pack_id'] != directory.name:
                    raise ValueError(f'Unexpected pack ID in {directory}')
                document = schemas[meta['schema_id']]
                pack = packs.load_pack(db, str(directory), schema_document=document)
                packs.reindex_entry_search(db, pack, document)
                counts[directory.name] = pack.entry_count

            if apply:
                saved = source.parent / f'5etools-previous-{stamp}'
                saved.mkdir()
                if replace_set:
                    from backend.models import ContentPack

                    for pack in db.query(ContentPack).filter_by(source_url='https://github.com/tjliqy/5etools-cn'):
                        if TARGET.fullmatch(pack.directory or '') and pack.directory not in counts:
                            target = root / pack.directory
                            previous = saved / pack.directory
                            os.replace(target, previous)
                            moved.append((None, target, previous))
                            packs._forget(db, pack)
                for directory in directories:
                    target = root / directory.name
                    previous = saved / directory.name
                    if target.exists():
                        os.replace(target, previous)
                    moved.append((directory, target, previous))
                    os.replace(directory, target)
                db.commit()
            else:
                db.rollback()
        except BaseException:
            db.rollback()
            for directory, target, previous in reversed(moved):
                if directory is not None and target.exists():
                    os.replace(target, directory)
                if previous.exists():
                    os.replace(previous, target)
            raise
    print(f"{'Installed' if apply else 'Validated'} {len(counts)} packs and {sum(counts.values())} entries", flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--replace-set', action='store_true', help='archive generated packs absent from a full rebuild')
    args = parser.parse_args()
    install(args.source, args.apply, args.replace_set)
