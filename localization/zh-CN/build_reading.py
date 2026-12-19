"""Create display-only supplements for installed Chinese 2014 catalog entries."""
import sys
import subprocess
from collections import Counter
from import_5etools import Path, collect, entry_id, identity, json, plain, read, re

root = Path(sys.argv[1])
out = Path(__file__).parents[2] / 'backend/services/characters/dnd_reading.json'
db = json.loads(subprocess.check_output(['docker','exec','grimoire-local-grimoire-1','python','-c',"""
import json, sqlite3
db=sqlite3.connect('file:/data/grimoire.db?mode=ro',uri=True)
print(json.dumps({i:[k,n,json.loads(v)] for i,k,n,v in db.execute("select entry_id,content_type,name,data from content_entries where schema_id='dnd-5e-2014'")}))
"""]))
raw = {entry_id(k,r): (k,r) for k,items in collect(root).items() for r in items if not r.get('_copy')}
fluff = {}
for file in [*root.glob('fluff-*.json'), *root.glob('class/fluff-*.json'), *root.glob('bestiary/fluff-*.json')]:
    for kind,rows in read(file).items():
        if kind.endswith('Fluff') and isinstance(rows,list):
            for r in rows:
                if r.get('entries'):
                    fluff[kind[:-5], identity(r), r.get('source')] = r['entries']

def lines(text):
    return [l.strip() for l in text.splitlines() if l.strip() and not l.startswith(('出处　','翻译　'))]

def introduction(entries,kind):
    if kind=='class' and entries and isinstance(entries[0],dict):
        lead=[]
        for value in entries[0].get('entries',[]):
            if not isinstance(value,str):
                break
            lead.append(plain(value))
        if lead:
            return lead[-1]
    paragraphs=[l for l in lines(plain(entries)) if len(l)>22 and '|' not in l and not l.startswith(('http','{@'))]
    return paragraphs[0] if paragraphs else ''

def stats(r):
    parts=[]
    for field,label in [('pantheon','神系'),('province','神职'),('domains','领域'),('symbol','圣徽'),('typicalSpeakers','使用者'),('script','文字'),('dialects','方言'),('capCrew','船员'),('capPassenger','乘员'),('ac','护甲等级'),('hp','生命值'),('cost','价格'),('senses','感官')]:
        v=r.get(field)
        if isinstance(v,list) and all(isinstance(x,str) for x in v):
            v='、'.join(v)
        if isinstance(v,(str,int,float)) and not isinstance(v,bool) and v and field!='cost':
            parts.append(label+'　'+plain(v))
    return '\n'.join(parts)

variants={}
for r in read(root/'fluff-races.json')['raceFluff']:
    mod=r.get('_copy',{}).get('_mod',{}).get('entries',{})
    if isinstance(mod,dict) and mod.get('mode')=='prependArr':
        variants[r['source'],r['name']]=mod['items']
item_types={r['abbreviation']:r['name'] for r in read(root/'items-base.json')['itemType'] if r.get('name') and r.get('abbreviation') and r.get('source') not in ('XPHB','XDMG')}
result={}
missing=Counter()
for ref,(kind,name,data) in db.items():
    key,r=raw.get(ref,('',{}))
    body=lines(data.get('description',''))
    extra={}
    intro=introduction(fluff.get(({'baseitem':'item','itemGroup':'item','subrace':'race'}.get(key,key),identity(r),r.get('source')),[]),kind) if kind in ('class','race','subrace') or not body else ''
    if kind=='subrace' and not intro:
        for (book,title),section in variants.items():
            if book==r.get('source') and title.startswith(r.get('raceName','').split(' (')[0]+' (') and title.endswith(('('+name+')','; '+name+')')):
                intro=introduction([section],kind)
                break
    if kind=='subclass':
        linked=[db[i] for i in data['feature_ids'].split(', ') if i in db]
        names={n for _,n,_ in linked}
        feature=next(v for _,n,v in linked if n==name)
        text=lines(feature['description'])
        while text and text[-1] in names:
            text.pop()
        intro='\n'.join(text)
    if intro and intro not in body:
        extra['intro']=intro
    if not body:
        if key=='itemGroup' and r.get('items'):
            names=[x.split('|')[0] for x in r['items'] if isinstance(x,str)]
            if names:
                extra['related']='、'.join(names)
        if kind in ('rule','bestiary_reference') and stats(r):
            extra['facts']=stats(r)
        if kind=='item' and not extra:
            category=item_types.get(r.get('type','').split('|')[0])
            if category:
                extra['category']=category
        if kind=='bestiary_reference' and not extra:
            sizes={'T':'微型','S':'小型','M':'中型','L':'大型','H':'巨型','G':'超巨型'}
            size='、'.join(sizes[k] for k in r.get('size',[]) if k in sizes)
            if size:
                extra['facts']='体型　'+size
        if not extra:
            missing[kind]+=1
            extra['missing']='当前资料没有收录详细说明。'
    if extra:
        result[ref]=extra
out.write_text(json.dumps(result,ensure_ascii=False,indent=1)+'\n','utf8')
print(Counter((db[i][0],key) for i,x in result.items() for key in x),missing)
print([(db[i][1],v['intro'][:20]) for i,v in result.items() if db[i][0]=='class'])
print('left',[(name,k) for i,(k,name,v) in db.items() if not lines(v.get('description','')) and i not in result and k in ('magic_item','rule')][:10])
