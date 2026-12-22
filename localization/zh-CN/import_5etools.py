"""Convert a local 5etools-cn checkout to Grimoire content packs."""

import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re


ABILITY = dict(zip(('str', 'dex', 'con', 'int', 'wis', 'cha'),
                   ('Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma')))
SCHOOL = dict(zip('ACDEINPTV', ('防护', '咒法', '预言', '惑控', '幻术', '死灵', '灵能', '变化', '塑能')))
TIME = {'action': '动作', 'bonus': '附赠动作', 'reaction': '反应', 'minute': '分钟', 'hour': '小时', 'round': '轮', 'day': '天'}
SIZES = dict(zip('TSMLHG', ('微型', '小型', '中型', '大型', '巨型', '超巨型')))
REVISED = {'XPHB', 'XDMG', 'XMM'}
BOOK_NAMES = {'PHB': '玩家手册 2014', 'DMG': '城主指南 2014', 'MM': '怪物图鉴 2014',
              'XPHB': '玩家手册 2024', 'XDMG': '城主指南 2024', 'XMM': '怪物图鉴 2025',
              'XGE': '赞纳萨的万事指南', 'TCE': '塔莎的万事坩埚'}
FILES = {'backgrounds.json': ('background',), 'feats.json': ('feat',),
         'races.json': ('race', 'subrace'), 'items-base.json': ('baseitem', 'itemMastery', 'itemProperty'),
         'items.json': ('item', 'itemGroup'), 'optionalfeatures.json': ('optionalfeature',),
         'conditionsdiseases.json': ('condition', 'disease', 'status'), 'variantrules.json': ('variantrule',),
         'actions.json': ('action',), 'languages.json': ('language',), 'vehicles.json': ('vehicle',),
         'rewards.json': ('reward',), 'deities.json': ('deity',), 'charcreationoptions.json': ('charoption',),
         'cultsboons.json': ('cult', 'boon'), 'trapshazards.json': ('trap', 'hazard'), 'objects.json': ('object',)}
REFERENCE = {'optionalfeature', 'itemMastery', 'itemProperty', 'disease', 'status',
             'variantrule', 'action', 'language', 'vehicle', 'reward', 'deity', 'charoption',
             'cult', 'boon', 'trap', 'hazard', 'object', 'monster'}
TAG = re.compile(r'\{@([\w-]+) ([^{}]+)\}')


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


MARKERS = {
    'h': '命中：', 'hom': '命中或未命中：', 'recharge': '充能（6）',
    'actSaveFail': '豁免失败：', 'actSaveSuccess': '豁免成功：',
    'actSaveSuccessOrFail': '无论豁免成功与否：',
    'hitYourSpellAttack': '你的法术攻击调整值', 'dcYourSpellSave': '你的法术豁免DC',
}
ATTRIBUTES = dict(zip(ABILITY, ('力量', '敏捷', '体质', '智力', '感知', '魅力')))
ATTRIBUTES['施法'] = '施法属性'


def ability_formula(node):
    name = node.get('name', '')
    label = {'Ki': '气', '纪律': '灵能'}.get(name, name)
    attrs = node.get('attributes') or []
    if not attrs or any(a not in ATTRIBUTES for a in attrs):
        return name
    ability = '或'.join(ATTRIBUTES[a] for a in attrs)
    terms = f'你的熟练加值＋你的{ability}调整值'
    if len(attrs) > 1:
        terms += '（由你选择）'
    if node['type'] == 'abilityDc':
        return f'{label}豁免DC＝8＋{terms}'
    return f'{label}攻击调整值＝{terms}'


def plain(value):
    if isinstance(value, str):
        def display(match):
            tag = match[1]
            parts = match[2].split('|')
            if tag in {'book', 'adventure'}:
                return parts[0]
            if tag == 'quickref':
                return (len(parts) > 4 and parts[4]) or parts[0]
            if tag == 'dc':
                return 'DC ' + parts[0]
            if tag in {'filter', '5etools', 'link'}:
                return parts[0]
            if tag in {'dice', 'damage', 'd20', 'hit', 'scaledice', 'scaledamage'}:
                return parts[0]
            return (parts[2] if len(parts) > 2 and parts[2] else parts[0]).split('#', 1)[0]

        value = value.replace('被{@quickref 掩护||3||全身掩护}或覆盖的地方', '全身掩护')
        value = re.sub(r'\{@(\w+)\}', lambda m: MARKERS.get(m[1], m[0]), value)
        while TAG.search(value):
            value = TAG.sub(display, value)
        return value
    if isinstance(value, list):
        return '\n'.join(filter(None, map(plain, value)))
    if isinstance(value, dict):
        if value.get('type') in {'abilityDc', 'abilityAttackMod'}:
            return ability_formula(value)
        if value.get('type') == 'table':
            lines = [' | '.join(map(plain, cells)) for cells in [value.get('colLabels', []), *value.get('rows', [])]]
            return plain([value.get('caption'), *lines])
        if value.get('type') == 'cell' and 'roll' in value:
            roll = value['roll']
            return str(roll['exact']) if 'exact' in roll else f"{roll.get('min', '')}–{roll.get('max', '')}"
        for key in ('optionalfeature', 'classFeature', 'subclassFeature'):
            if key in value:
                return plain(value[key].split('|')[0])
        return plain([value.get('name'), value.get('entry'), value.get('entries'), value.get('items')])
    return '' if value is None else str(value)


def item_template(text, name):
    if name not in ('屠杀箭', '屠杀弩矢') or '{=baseName/l}' not in text:
        return text
    base = name[2:]
    return (text.replace('{=baseName/at} {=baseName/l} 的杀戮', name)
            .replace('{@i {=baseName/l}的龙类屠杀箭}', '屠龙' + base)
            .replace('{@i {=baseName/l}的蓝龙屠戮}', '屠蓝龙' + base)
            .replace('{=baseName/a} {=baseName/l} 的杀戮', name)
            .replace('{=baseName/a} {=baseName/l}屠戮武器', name)
            .replace('一把非魔法的{=baseName/l}', '一支非魔法的' + base)
            .replace('{=baseName/l}', base))


def group_members(row):
    return '\n'.join(item.split('|')[0] for item in row.get('items', []) if isinstance(item, str))


def feature_description(entries, note):
    # Some Chinese packs flatten both formula nodes to their shared name.
    def restore(match):
        terms = f'你的熟练加值＋你的{match[2]}调整值'
        return f'{match[1]}法术豁免DC＝8＋{terms}\n法术攻击调整值＝{terms}'

    return re.sub(
        r'(豁免DC[^\r\n]*攻击[^\r\n]*?(魅力|智力|感知|施法属性)调整值。?\r?\n)法术\r?\n法术(?=\r?$)',
        restore, plain([entries, note]), flags=re.M,
    )


def is_revised(row, revised_books):
    if row.get('edition') in {'one', 'classic'}:
        return row['edition'] == 'one'
    return row.get('source') in revised_books


def identity(row):
    return str(row.get('ENG_name') or row.get('name') or row.get('abbreviation', '')).strip().casefold()


def revised_print(ref):
    if isinstance(ref, dict):
        ref = ref.get('uid', '')
    return isinstance(ref, str) and ref.split('|')[-1].upper() in REVISED


def entry_id(kind, row):
    keys = ('source', 'classSource', 'className', 'subclassSource', 'subclassShortName', 'level', 'raceName')
    # The RHW Reanimator was translated again. Its hash predates the new
    # short name and is also stored on cards and in feature/spell rules.
    if (kind == 'subclassFeature' and row.get('subclassSource') == 'RHW'
            and row.get('classSource') == 'EFA' and row.get('subclassShortName') == '苏生师'):
        row = dict(row, subclassShortName='掘坟人')
    raw = [kind, identity(row), *(row.get(k) for k in keys)]
    return '5et-cn-' + sha256(json.dumps(raw, ensure_ascii=False).encode()).hexdigest()[:24]


def skills(row):
    entries = row.get('skillProficiencies') or []
    # Alternate proficiency sets need a player choice. Only grant skills shared by every set.
    choices = [{k.title().replace(' Of ', ' of ') for k, v in e.items() if v is True} for e in entries]
    return sorted(set.intersection(*choices)) if choices else []


def spell_fields(row):
    components = row.get('components', {})
    distance = row.get('range', {}).get('distance', {})
    unit = {'feet': '尺', 'miles': '里', 'self': '自身', 'touch': '触及', 'unlimited': '无限', 'sight': '视线内'}
    duration = row.get('duration', [])
    return dict(level=row.get('level', 0), school=SCHOOL.get(row.get('school'), row.get('school', '')),
                casting_time='／'.join(f"{t.get('number', '')}{TIME.get(t.get('unit'), t.get('unit', ''))}" for t in row.get('time', [])),
                range=f"{distance.get('amount', '')}{unit.get(distance.get('type'), distance.get('type', ''))}",
                components='、'.join(k.upper() for k in ('v', 's', 'm') if components.get(k)) +
                ('（' + plain(components['m'] if isinstance(components['m'], str) else components['m'].get('text')) + '）'
                 if isinstance(components.get('m'), (str, dict)) else ''),
                duration='／'.join({'instant': '立即', 'permanent': '持续至解除', 'special': '特殊'}.get(d.get('type'),
                                    str(d.get('duration', {}).get('amount', '')) + TIME.get(d.get('duration', {}).get('type'), '')) for d in duration),
                concentration=any(d.get('concentration') for d in duration), ritual=bool(row.get('meta', {}).get('ritual')))


def core_fields(kind, row, year):
    if kind == 'spell':
        return spell_fields(row)
    if kind == 'background':
        abilities = row.get('ability', [])
        choices = [v.get('choose', {}) for v in abilities]
        names = [ABILITY[k] for choice in choices for k in choice.get('from', choice.get('weighted', {}).get('from', [])) if k in ABILITY]
        return dict(skill_proficiencies=skills(row), ability_scores=', '.join(dict.fromkeys(names or ABILITY.values())) if year == 2024 else '')
    if kind in {'species', 'race', 'subrace'}:
        speed = row.get('speed', 0)
        result = dict(size='／'.join(SIZES.get(s, s) for s in row.get('size', [])), speed=speed.get('walk', 0) if isinstance(speed, dict) else speed,
                      skill_proficiencies=skills(row))
        if year == 2014 and len(row.get('ability', [])) == 1:
            result.update({f'{name.lower()}_increase': row['ability'][0][key] for key, name in ABILITY.items() if key in row['ability'][0]})
        return result
    if kind == 'feat':
        return {'category': {'O': '起源', 'G': '通用', 'FS': '战斗风格', 'EB': '史诗恩赐'}.get(row.get('category'), row.get('category', ''))}
    if kind == 'item':
        value = row.get('value')
        cost = f'{value / 100:g} 金币' if isinstance(value, (int, float)) else ''
        mastery = [x.get('mastery', '') if isinstance(x, dict) else x for x in row.get('mastery', [])]
        return dict(weight=row.get('weight'), cost=cost, damage=row.get('dmg1', ''), armor_class=str(row.get('ac', '')), strength=row.get('strength'),
                    mastery='、'.join(x.split('|')[0] for x in mastery if isinstance(x, str) and x))
    if kind == 'magic_item':
        return dict(rarity={'common': '普通', 'uncommon': '非普通', 'rare': '稀有', 'very rare': '极稀有', 'legendary': '传奇', 'artifact': '神器'}.get(row.get('rarity'), row.get('rarity', '')), attunement=bool(row.get('reqAttune')))
    return {}


def indexed(data, folder):
    root = data / folder
    index = read(root / 'index.json')
    for name in sorted(set(index.values())):
        if Path(name).name != name:
            raise ValueError(f'Invalid {folder} index path: {name}')
        yield read(root / name)


def collect(data):
    rows = defaultdict(list)
    for name, keys in FILES.items():
        if not (data / name).is_file():
            continue
        document = read(data / name)
        for key in keys:
            rows[key].extend(document.get(key, []))
    for folder, keys in (('class', ('class', 'subclass', 'classFeature', 'subclassFeature')),
                         ('spells', ('spell',)), ('bestiary', ('monster',))):
        for doc in indexed(data, folder):
            for key in keys:
                rows[key].extend(doc.get(key, []))
    return rows


def build(rows, books, out, revision, titles, revised_books):
    classes = {(r['name'], r['source']): r for r in rows['class']}
    feats = {(r['name'].casefold(), r['source'].casefold()): r for r in rows['feat'] if 'name' in r and 'source' in r and not r.get('_copy')}
    features = defaultdict(list)
    for kind in ('classFeature', 'subclassFeature'):
        for row in rows[kind]:
            key = (row.get('className'), row.get('classSource', 'PHB'), row.get('subclassShortName'), row.get('subclassSource'))
            features[key].append((kind, row))

    for year in (2014, 2024):
        packs = defaultdict(lambda: defaultdict(dict))
        for raw_kind, entries in rows.items():
            if raw_kind in {'classFeature', 'subclassFeature'}:
                continue
            revised_names = {identity(r) for r in entries if is_revised(r, revised_books)}
            for row in entries:
                name = row.get('name') or row.get('abbreviation')
                source = row.get('source')
                revised = is_revised(row, revised_books)
                if not name or not source or row.get('_copy') or (books and source not in books):
                    continue
                if year == 2014 and revised:
                    continue
                if year == 2024 and not revised and (identity(row) in revised_names or any(
                        revised_print(ref) for ref in row.get('reprintedAs', []))):
                    continue
                kind = raw_kind
                if kind in {'baseitem', 'itemGroup', 'item'}:
                    kind = 'magic_item' if row.get('rarity', 'none') not in {'none', 'unknown', 'vary'} or row.get('wondrous') else 'item'
                if year == 2024 and kind in {'race', 'subrace'}:
                    kind = 'species'
                if kind in REFERENCE:
                    kind = 'rule' if kind != 'monster' else 'bestiary_reference'
                desc = plain([row.get('entries'), row.get('additionalEntries'), row.get('entriesHigherLevel'), row.get('trait'), row.get('action')])
                desc = item_template(desc, name)
                if not desc and raw_kind == 'itemGroup':
                    desc = group_members(row)
                book = titles.get(source, source)
                note = f"出处　{book}" + (f" · 第 {row['page']} 页" if row.get('page') else '')
                legacy = year == 2024 and not revised
                if legacy:
                    note += '\n旧版兼容条目，由主持人确认后使用。'
                    if kind == 'background':
                        note += '按 2024 规则选择属性加值和起源专长。'
                if row.get('translator'):
                    note += '\n翻译　' + plain(row['translator'])
                record = dict(_id=entry_id(raw_kind, row), name=name, description=plain([desc, note]), _tags=[source, str(year), *(['旧版兼容'] if legacy else [])], **core_fields(kind, row, year))
                record['source_book'] = f'{book} · 旧版兼容' if legacy else book
                if kind == 'subrace' and row.get('raceName'):
                    record['race'] = row['raceName']
                if kind in {'race', 'subrace', 'species'}:
                    traits = []
                    for index, trait in enumerate(row.get('entries', [])):
                        if not isinstance(trait, dict) or not trait.get('name'):
                            continue
                        trait_id = entry_id('trait', dict(row, ENG_name=f"{identity(row)}:{trait.get('ENG_name', trait['name'])}:{index}"))
                        traits.append((trait_id, trait['name']))
                        packs[source]['trait'][trait_id] = dict(
                            _id=trait_id, name=trait['name'], description=plain([trait.get('entries'), note]),
                            source_book=record['source_book'], race=name, species=name, _tags=[source, str(year)])
                    record['trait_ids'] = ', '.join(x[0] for x in traits)
                    record['traits'] = ', '.join(x[1] for x in traits)
                if kind == 'background' and year == 2024 and revised:
                    for options in row.get('feats', []):
                        for tag in options:
                            feat_name, _, feat_source = tag.partition('|')
                            feat = feats.get((feat_name.casefold(), feat_source.casefold()))
                            if feat and (not books or feat['source'] in books):
                                record.update(feat=feat['name'], feat_id=entry_id('feat', feat))
                                break
                if kind in {'rule', 'bestiary_reference'}:
                    record['category'] = raw_kind
                if kind == 'class':
                    casting = {'full': 'full', '1/2': 'half', '1/3': 'third', 'pact': 'pact'}.get(row.get('casterProgression'), '')
                    if year == 2014 and casting == 'half' and row.get('spellcastingAbility') == 'int':
                        casting = 'half_up'
                    choice = next((x['choose'] for x in row.get('startingProficiencies', {}).get('skills', []) if 'choose' in x), {})
                    grants = [x for x in row.get('proficiency', []) if x in ABILITY]
                    record.update(hit_die=row.get('hd', {}).get('faces', 0), saving_throws=', '.join(ABILITY[x] for x in grants),
                                  spellcasting=ABILITY.get(row.get('spellcastingAbility'), '').lower(), caster_type=casting,
                                  caster_from_level=2 if legacy and casting == 'half' else int(bool(casting)),
                                  skill_choices=choice.get('count', 0), skill_options=[x.title().replace(' Of ', ' of ') for x in choice.get('from', [])])
                    key = (name, source, None, None)
                elif kind == 'subclass':
                    parent = classes.get((row.get('className'), row.get('classSource', 'PHB')))
                    if parent is None:
                        continue
                    record['class'] = parent['name']
                    key = (row['className'], row.get('classSource', 'PHB'), row.get('shortName', name), source)
                else:
                    key = None
                if key:
                    progression = defaultdict(dict)
                    for feature_kind, feature in features.get(key, []):
                        # WoW replacements belong to specific builds, not every
                        # XPHB barbarian or ranger that reaches this level.
                        if (feature_kind == 'classFeature' and feature.get('isClassFeatureVariant')
                                and feature.get('source') == 'WoW' and source == 'XPHB'):
                            continue
                        level = max(3 if legacy and kind == 'subclass' else 1, feature['level'])
                        feature_id = entry_id(feature_kind, feature)
                        progression[level][feature_id] = feature['name']
                        packs[source]['feature'][feature_id] = dict(_id=feature_id, name=feature['name'], level=level,
                            description=feature_description(feature.get('entries'), note), **{'class': key[0]},
                            source_book=record['source_book'], _tags=[source, str(year)])
                    if kind == 'subclass':
                        record['level'] = min(progression, default=3)
                    start = record.get('level', 1)
                    record['feature_ids'] = ', '.join(progression[start])
                    record['feature_names'] = ', '.join(progression[start].values())
                    if progression:
                        by_level = {lv: f"{lv} 级 · {'、'.join(p.values())}" for lv, p in sorted(progression.items()) if p}
                        for level in range(1, 21):
                            record[f'progression_{level}'] = '；'.join(text for lv, text in by_level.items() if lv <= level)
                            record[f'grants_{level}'] = ', '.join(fid for lv, items in sorted(progression.items()) if lv <= level for fid in items)
                        record['grants_all'] = ', '.join(fid for items in progression.values() for fid in items)
                        record['description'] += '\n\n等级特性\n' + '\n'.join(by_level.values())
                packs[source][kind][record['_id']] = {k: v for k, v in record.items() if v is not None}

        for source, types in sorted(packs.items()):
            slug = re.sub(r'[^a-z0-9-]+', '-', source.lower())
            if not slug or slug == '-':
                raise ValueError(f'Invalid book code: {source}')
            pack_id = f'5etools-cn-{year}-{slug}'
            directory = out / pack_id
            directory.mkdir()
            write(directory / '_meta.json', dict(pack_id=pack_id, schema_id=f'dnd-5e-{year}',
                name=f"{titles.get(source, source)} · D&D {year} 简体中文", version=revision[:20],
                description=f'供 D&D {year} 角色卡选用。数据来源 {source}，上游版本 {revision}。',
                license='CC-BY-NC-SA-4.0', license_url='https://creativecommons.org/licenses/by-nc-sa/4.0/',
                attribution='中文本地化 © Kiwee 与贡献者，来自 5etools-cn。已转换字段及正文格式。原作及第三方内容按各自来源的条款使用。\nhttps://github.com/tjliqy/5etools-cn/blob/cn2.0/LICENSE.md',
                source_url='https://github.com/tjliqy/5etools-cn', content_types={
                    'bestiary_reference': {'label': '怪物资料', 'fields': {'name': {'type': 'text', 'label': '名称'},
                                           'category': {'type': 'text', 'label': '分类'}, 'description': {'type': 'textarea', 'label': '说明'}}},
                    'rule': {'label': '规则资料', 'fields': {'name': {'type': 'text', 'label': '名称'},
                             'category': {'type': 'text', 'label': '分类'}, 'description': {'type': 'textarea', 'label': '说明'}}}}))
            for kind, entries in sorted(types.items()):
                write(directory / f'{kind}.json', list(entries.values()))
        print(f'D&D {year}: {len(packs)} packs, {sum(len(rows) for types in packs.values() for rows in types.values())} entries', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path, help='data directory of a 5etools-cn checkout')
    parser.add_argument('output', type=Path, help='new, empty output directory')
    parser.add_argument('--revision', required=True, help='5etools-cn commit SHA')
    parser.add_argument('--books', nargs='+', help='limit output to these source codes')
    args = parser.parse_args()
    source_rows = collect(args.data)
    titles = dict(BOOK_NAMES)
    revised_books = set(REVISED)
    for name, key in (('books.json', 'book'), ('adventures.json', 'adventure')):
        if (args.data / name).is_file():
            for book in read(args.data / name).get(key, []):
                if book.get('id') and book.get('name'):
                    titles[book['id']] = book['name']
                    if str(book.get('published', '')) >= '2024-09-17':
                        revised_books.add(book['id'])
    args.output.mkdir(parents=True)
    build(source_rows, set(args.books or []), args.output, args.revision, titles, revised_books)
