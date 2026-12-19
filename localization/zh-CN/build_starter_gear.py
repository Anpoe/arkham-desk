"""Generate 2014 starter choices from the local 5etools-cn snapshot and installed catalog."""
import json
import re
import subprocess
import sys
from pathlib import Path

source = Path(sys.argv[1])
target = Path(__file__).parents[2] / 'frontend/src/components/characters/starterGear.json'
def read(path):
    return json.loads((source / path).read_text('utf8'))

catalog = json.loads(subprocess.check_output(['docker','exec','grimoire-local-grimoire-1','python','-c',"""
from pathlib import Path
import json
print(json.dumps([(f.parent.name.split('2014-')[1], f.stem, r['name'], r['_id'])
 for f in Path('/data/character-content').glob('5etools-cn-2014-*/*.json')
 if f.stem in ('item','class','background') for r in json.loads(f.read_text())]))
"""]))
def norm(name):
    return re.sub(r'\s+', '', name.lower().replace('（','(').replace('）',')'))
ids = {(book,kind,norm(name)):ref for book,kind,name,ref in catalog}
pools = {}
refs = {}
for row in read('items-base.json')['baseitem'] + read('items.json')['item']:
    if row['source']!='PHB':
        continue
    name = row['name']
    kind = row.get('type')
    pool = {'AT':'toolArtisan','INS':'instrumentMusical','GS':'setGaming'}.get(kind)
    if kind == 'SCF':
        pool = 'focusSpellcasting' + {'arcane':'Arcane','druid':'Druidic','holy':'Holy'}[row['scfType']]
    if kind in ('M','R') and row.get('weaponCategory'):
        pool = 'weapon' + row['weaponCategory'].title()
        if kind=='M':
            pools.setdefault(pool+'Melee',[]).append(name)
    if pool:
        pools.setdefault(pool,[]).append(name)
        refs[name]=ids.get(('phb','item',norm(name)))

def convert(raw):
    item = {'item':raw} if isinstance(raw,str) else raw
    if 'equipmentType' in item:
        key=item['equipmentType']
        assert pools[key]
        return {'pool':key,'qty':item.get('quantity',1)}
    result={}
    if 'item' in item:
        name,_,book=item['item'].partition('|')
        key={'奥术法器':'Arcane','德鲁伊法器':'Druidic','圣徽':'Holy'}.get(name)
        if key:
            result['pool']='focusSpellcasting'+key
        else:
            result['name']=name
            ref=ids.get(((book or 'phb').lower(),'item',norm(name)))
            if ref:
                refs[name]=ref
    elif 'special' in item:
        result['name']=item['special']
    if 'quantity' in item:
        result['qty']=item['quantity']
    if 'displayName' in item:
        result['label']=item['displayName']
    money=item.get('containsValue',item.get('value',0))
    if money:
        result['cp']=money
    assert result
    return result

plans={}
for kind,rows in [('class',[r for f in source.glob('class/class-*.json') for r in read(f.resolve()).get('class',[])]),('background',read('backgrounds.json')['background'])]:
    for row in rows:
        ref=ids.get((row['source'].lower(),kind,norm(row['name'])))
        groups=row.get('startingEquipment',[])
        if kind=='class' and groups:
            groups=groups.get('defaultData',[])
        if ref and groups:
            plans[ref]={'name':row['name'],'groups':[[[convert(i) for i in items] for items in group.values()] for group in groups]}
    print(kind,sum(ref in plans for book,k,name,ref in catalog if k==kind),[name for book,k,name,ref in catalog if k==kind and ref not in plans][:12])
target.write_text(json.dumps(dict(plans=plans,pools=pools,refs=refs),ensure_ascii=False,separators=(',',':'))+'\n','utf8')
print('fallback',sorted({i['name'] for plan in plans.values() for g in plan['groups'] for opt in g for i in opt if 'name' in i and i['name'] not in refs})[:14])
