"""Read-only integration checks against an installed 2014/2024 Grimoire library."""
import json
import sqlite3
from pathlib import Path
from backend.services.characters.class_options import with_class_options
from backend.services.characters.schema import validate_schema, compute_values, _build_context
from backend.services.characters.profile_training import linked_entry

db = sqlite3.connect('file:/data/grimoire.db?mode=ro', uri=True)
disk = set()
for path in Path('/data/character-content').glob('5etools-cn-*/*.json'):
    if path.name != '_meta.json':
        disk.update((path.parent.name, r['_id']) for r in json.loads(path.read_text()))
entries = set(db.execute("select source,entry_id from content_entries where source like '5etools-cn-%'"))
assert entries == disk, (len(entries-disk), len(disk-entries))
assert db.execute("select count(*) from content_search").fetchone() == db.execute(
    "select count(*) from content_entries").fetchone()
assert not db.execute("select 1 from content_entries where instr(data,'[[%7B')>0 limit 1").fetchone()
print('Indexed entries',len(entries))
for sid, raw in db.execute("select schema_id,document from character_schemas where schema_id in ('dnd-5e-2014','dnd-5e-2024')"):
    s = validate_schema(with_class_options(json.loads(raw)),stored=True)
    revised = sid.endswith('2024')
    catalog = {}
    refs = {}
    for source,uid,name,data in db.execute("select source,entry_id,name,data from content_entries where schema_id=?",(sid,)):
        assert uid not in catalog
        catalog[uid] = linked_entry(sid,uid,json.loads(data))
        if source.split('-')[-1] in (('xphb','xdmg') if revised else ('phb','dmg')):
            refs[name]=uid
    def pick(name,**per):
        return {'_ref':refs[name],'_per':per}
    def worn(name,**kwargs):
        return pick(name,**{'qty':1,'equipped':True,'attuned':True,**kwargs})
    def calculate(**changes):
        data=dict(level=5,constitution=14,strength=10,klass=pick('战士'))
        data.update(changes)
        return {**_build_context(s,data,catalog),**compute_values(s,data,catalog)}
    armor=calculate(equipment=[worn('链甲')])
    assert armor['armor_class']==16 and armor['cn_speed']==20 and armor['cn_noisy']
    assert not armor['cn_untrained']
    assert calculate(klass=pick('法师'), equipment=[worn('链甲')])['cn_untrained']
    assert calculate(equipment=[worn('链甲',qty=0)])['armor_class']==10
    assert calculate(equipment=[worn('链甲')],strength=13)['cn_speed']==30
    assert calculate(equipment=[worn('盾牌')],shield=True)['armor_class']==12
    assert calculate(feats=[pick('警觉')])['initiative']==('+3' if revised else '+5')
    assert calculate(feats=[pick('健壮')])['hp_max']==54
    assert calculate(feats=[pick('健壮')],hp_max=22)['hp_max']==22
    assert calculate(feats=[pick('中甲大师')],equipment=[worn('鳞甲')],dexterity=16)['cn_noisy']==revised
    assert calculate(magic_items=[worn('防护戒指',attuned=False)])['armor_class']==10
    assert calculate(magic_items=[worn('防护戒指',equipped=False)])['armor_class']==10
    assert calculate(magic_items=[worn('防护戒指',qty=0)])['armor_class']==10
    assert calculate(magic_items=[worn('防御护腕')])['armor_class']==12
    assert calculate(magic_items=[worn('防御护腕')],shield=True)['armor_class']==12
    magic=calculate(magic_items=list(map(worn,['+1 板甲','+1 盾牌','防护戒指','防护斗篷'])))
    assert magic['armor_class']==24 and magic['strength_save']=='+5'
    assert calculate(_overrides={'armor_class':21},equipment=[worn('链甲')])['armor_class']==21
    print(sid,len(catalog),'OK')
