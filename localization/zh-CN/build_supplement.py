"""Build additive packs from the pinned Chinese repository and resolved 5etools records."""
import json
import sys
import re
from pathlib import Path
import import_5etools as converter

root, out = map(Path, sys.argv[1:3])
revision = sys.argv[3]
data = root / 'data'
rows = converter.defaultdict(list)
titles = dict(converter.BOOK_NAMES)
revised = set(converter.REVISED)
for key in ('book', 'adventure'):
    for b in converter.read(data / (key+'s.json'))[key]:
        titles[b['id']] = b['name']
        if str(b.get('published','')) >= '2024-09-17':
            revised.add(b['id'])
for doc in converter.indexed(data,'class'):
    for kind in ('classFeature','subclassFeature'):
        rows[kind].extend(doc.get(kind,[]))
converter.REFERENCE.update(['recipe','psionic'])
details = {}
items = {}
for kind, category, raw, body, fields, source, title in converter.read(root/'resolved.json'):
    if not raw.get('name') or not source:
        continue
    raw['source'] = source
    raw.pop('_copy',None)
    titles.setdefault(source,title)
    if kind == 'magicvariant':
        kind = 'item'
    if category == 'magicItems':
        raw['wondrous'] = True
    if raw.get('edition') in ('一','经典'):
        raw['edition'] = {'一':'one','经典':'classic'}[raw['edition']]
    key = converter.entry_id(kind,raw)
    if body:
        body = re.sub(r'\[\[%7B[^|]*\|([^\]]*)\]\]', r'\1', body)
        body = re.sub(r'^#{1,6} +', '', body, flags=re.M)
        details[key] = converter.item_template(converter.plain(body).replace('**',''), raw['name'])
    if category in ('armors','weapons'):
        items[key] = {k:v for k,v in fields.items() if k in ('weaponProperties','weaponCategory','armorCategory','stealth') and v}
        items[key].update({k:raw[k] for k in ('property','dmgType','dmg2','range','type','weaponCategory') if k in raw})
    rows[kind].append(raw)
out.mkdir()
converter.build(rows,set(),out,revision,titles,revised)
for path in out.glob('*/*.json'):
    entries=converter.read(path)
    if path.stem=='_meta':
        entries['attribution']=entries['attribution'].replace('cn2.0',revision)
    else:
        for row in entries:
            body=details.get(row['_id'])
            if body:
                note=row['description'].partition('出处　')
                row['description']=body+'\n'+note[1]+note[2]
            fields=items.get(row['_id'],{})
            if fields.get('stealth'):
                row['stealth']=fields['stealth']
            if fields.get('weaponProperties'):
                row['properties']=fields['weaponProperties']
    converter.write(path,entries)
converter.write(out.parent/'item-links.json',items)
# Extend the existing lookup tables by ID without replacing corrections for older packs.
import build_picker_metadata as picker
import build_training_metadata as training
tables = Path(__file__).resolve().parents[2] / 'backend/services/characters'
names = {}
for entries in rows.values():
    for row in entries:
        names[converter.identity(row)] = row['name']
for table, categories in [('dnd_picker', ('baseitem','item','itemGroup','feat')),
                          ('dnd_training', ('class','race','subrace','background'))]:
    existing = converter.read(tables / (table + '.json'))
    before=len(existing)
    for kind in categories:
        for row in rows[kind]:
            key=converter.entry_id(kind,row)
            if key in existing:
                continue
            values = (training.metadata(row,names) if table=='dnd_training' else
                      picker.feat(row) if kind=='feat' else picker.item(row))
            if values:
                existing[key]=values
    print(table,len(existing)-before)
    if table=='dnd_picker':
        (tables/'dnd_picker.json').write_text(json.dumps(existing, ensure_ascii=False,sort_keys=True), encoding='utf8')
    else:
        converter.write(tables/'dnd_training.json',existing)
# Preserve base item, numeric bonuses and activation requirements separately from prose.
links = {}
for kind, category, raw, body, fields, source, title in converter.read(root/'resolved.json'):
    if category not in ('armors','weapons','magicItems') or not raw.get('name'):
        continue
    raw['source']=source
    key=converter.entry_id('item' if kind=='magicvariant' else kind,raw)
    code=str(raw.get('type','')).split('|')[0]
    if code not in ('M','R','S','LA','MA','HA') and raw.get('ENG_name') not in (
        'Ring of Protection','Cloak of Protection','Bracers of Defense'):
        continue
    links[key]={k:raw[k] for k in ('baseItem','property','dmgType','dmg1','dmg2','range','type',
        'weaponCategory','ac','strength','stealth','bonusWeapon','bonusWeaponAttack','bonusWeaponDamage','bonusAc') if k in raw}
    if raw.get('ENG_name') in ('Ring of Protection','Cloak of Protection','Bracers of Defense'):
        links[key]['protection']=raw['ENG_name'].split()[0]
    if raw.get('reqAttune'):
        links[key]['requiresAttunement']=True
(tables/'dnd_item_links.json').write_text(json.dumps(links,ensure_ascii=False,sort_keys=True,indent=1),encoding='utf8')
