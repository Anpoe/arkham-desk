"""Translate the presentation of Grimoire's installed server-wide starter sheets."""

import html
import json
import re
import sys
from contextlib import closing
from pathlib import Path


DISPLAY_KEYS = frozenset({'label', 'label_plural', 'add_label', 'placeholder', 'message', 'title', 'help', 'hint'})
MARKUP = re.compile(r'''(<!--.*?-->|<(?:[^>"']|"[^"]*"|'[^']*')+>)''', re.DOTALL)
DISPLAY_ATTRIBUTE = re.compile(r'(?<=\s)(label|title|placeholder|aria-label|labels|titles)="([^"]*)"')
LAYOUT_KEYS = ('layout_html', 'mobile_layout_html')


def translate_text(text, translate):
    trimmed = text.strip()
    if not trimmed:
        return text
    translated = translate(html.unescape(trimmed))
    if translated == html.unescape(trimmed):
        return text
    return text.replace(trimmed, html.escape(translated), 1)


def translate_layout(layout, translate):
    def translate_attribute(match):
        key, text = match.groups()
        return f'{key}="' + '|'.join(translate_text(item, translate) for item in text.split('|')) + '"'

    parts = MARKUP.split(layout)
    for index, fragment in enumerate(parts):
        if index % 2 == 0:
            parts[index] = translate_text(fragment, translate)
        elif not fragment.startswith('<!--'):
            parts[index] = DISPLAY_ATTRIBUTE.sub(translate_attribute, fragment)
    return ''.join(parts)


def translate_sheet(document, translate):
    def visit(value, *, root=False):
        if isinstance(value, list):
            return [visit(item) for item in value]
        if not isinstance(value, dict):
            return value
        result = {}
        for key, item in value.items():
            if root and key in LAYOUT_KEYS:
                result[key] = translate_layout(item, translate)
            elif isinstance(item, str) and (key in DISPLAY_KEYS or (root and key in {'name', 'description'})):
                result[key] = translate(item)
            else:
                result[key] = visit(item)
        return result

    return visit(document, root=True)


def install(dictionary_path):
    from backend.config.db import get_db, init_database
    from backend.routers.characters.core import _store_schema
    from backend.services.characters.schema import validate_schema
    from backend.services.characters.user_schemas import server_schema_row

    dictionaries = json.loads(Path(dictionary_path).read_text(encoding='utf-8'))
    init_database()
    with closing(get_db()) as sessions:
        db = next(sessions)
        updates = []
        for sheet_id, translations in dictionaries.items():
            row = server_schema_row(db, sheet_id)
            if row is None:
                raise RuntimeError(f'Install the server-wide {sheet_id} sheet first')
            translated = translate_sheet(row.document, lambda text: translations.get(text, text))
            validate_schema(translated)
            updates.append((row, translated))

        for row, translated in updates:
            if translated != row.document:
                _store_schema(db, None, translated, source_id=row.source_id,
                              source_url=row.source_url, source_version=row.source_version)
            print(f'{row.schema_id}: {translated["name"]}', flush=True)


if __name__ == '__main__':
    install(sys.argv[1])
