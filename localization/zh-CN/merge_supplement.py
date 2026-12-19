"""Run inside Grimoire with the output of build_supplement.py staged under /data."""
import json,sqlite3,shutil,sys,tempfile
from pathlib import Path
from collections import Counter
from contextlib import closing
from backend.config.db import get_db
from backend.services.characters import packs
from backend.services.characters.user_schemas import server_schema_row

root=Path(packs.CONTENT_DIR)
import argparse
parser=argparse.ArgumentParser()
parser.add_argument("source",type=Path)
parser.add_argument("--apply",action="store_true")
parser.add_argument("--refresh-new-since",type=Path)
args=parser.parse_args()
source=args.source.resolve()
baseline=None
if args.refresh_new_since:
    with closing(sqlite3.connect(args.refresh_new_since.as_uri()+'?mode=ro',uri=True)) as original:
        baseline=set(original.execute("select source,entry_id from content_entries"))
assert source.parent==root.parent and source!=root and source.name.startswith('source-')
work=Path(tempfile.mkdtemp(dir=root.parent,prefix='merge-'))
stage=work/'stage'
backup=work/'original'
stage.mkdir()
backup.mkdir()
def read(path):
    return json.loads(path.read_text()) if path.exists() else []
def write(path,obj):
    path.write_text(json.dumps(obj,ensure_ascii=False,indent=2))
counts=Counter()
seen=set()
for path in root.glob('*/*.json'):
    if path.name!='_meta.json':
        seen.update((path.parent.name[11:15],r['_id']) for r in read(path))
for incoming in sorted(source.glob('5etools-cn-*')):
    old=root/incoming.name
    new=stage/incoming.name
    if old.exists():
        shutil.copytree(old,new)
    else:
        new.mkdir()
    dirty=False
    needed=set()
    for file in sorted(incoming.glob('*.json'),key=lambda f:f.stem in ('feature','trait')):
        if file.name=='_meta.json':
            continue
        target=new/file.name
        existing=read(target)
        ids={r['_id']:r for r in existing}
        def key(r):
            return (r['name'],r.get('class'),r.get('race'),r.get('category') if file.stem=='rule' else None)
        names={key(r) for r in existing}
        incoming_rows=read(file)
        # A rarity table can share a name with its lowest-tier example.
        # Preserve both descriptions without creating an indistinguishable pick.
        if file.stem=='magic_item':
            tables={r['name']:r for r in incoming_rows if r.get('rarity')=='varies'}
            for r in incoming_rows:
                table=tables.get(r['name'])
                if table and table is not r and table['description']!=r['description']:
                    r['description']+='\n\n各稀有度效果\n'+table['description']
        for row in incoming_rows:
            uid=row['_id']
            identity=(new.name[11:15],uid)
            if file.stem in ('feature','trait') and uid not in needed:
                continue
            if uid in ids:
                prev=ids[uid]
                if baseline is not None and (new.name,uid) not in baseline and row.get('description') and row['description']!=prev.get('description'):
                    prev['description']=row['description']
                    dirty=True
                    counts['normalized']+=1
                for k in ('stealth','properties','damage','strength','mastery','armor_class'):
                    if row.get(k) and not prev.get(k):
                        prev[k]=row[k]
                        counts['field_'+k]+=1
                        dirty=True
                continue
            if baseline is not None or identity in seen or (file.stem not in ('trait','feature') and key(row) in names):
                continue
            for prop in ('trait_ids','grants_all','feature_ids'):
                needed.update(row.get(prop,'').split(', '))
            seen.add(identity)
            names.add(key(row))
            existing.append(row)
            counts[file.stem]+=1
            dirty=True
        if existing:
            write(target,existing)
    if dirty:
        meta=read(incoming/'_meta.json')
        if old.exists():
            prev=read(old/'_meta.json')
            if baseline is None and meta['version'] not in prev['description']:
                prev['description']+=' 补充资料版本 '+meta['version']+'。'
            if baseline is None and meta['version'] not in prev['attribution']:
                prev['attribution']+='\n'+meta['attribution'].splitlines()[-1]
            meta=prev
        write(new/'_meta.json',meta)
    else:
        shutil.rmtree(new)
print(work,counts,flush=True)
with closing(get_db()) as gen:
    db=next(gen)
    docs={y:server_schema_row(db,'dnd-5e-'+y).document for y in ('2014','2024')}
    moves=[]
    try:
        if '--apply' in sys.argv:
            with closing(sqlite3.connect(root.parent/'grimoire.db')) as live, closing(sqlite3.connect(work/'before.db')) as snap:
                live.backup(snap)
        for folder in sorted(stage.iterdir()):
            doc=docs[folder.name[11:15]]
            pack=packs.load_pack(db,str(folder),schema_document=doc)
            packs.reindex_entry_search(db,pack,doc)
        print('validated',len(list(stage.iterdir())),flush=True)
        if '--apply' in sys.argv:
            for folder in sorted(stage.iterdir()):
                target=root/folder.name
                saved=backup/folder.name
                if target.exists():
                    target.rename(saved)
                moves.append((folder,target,saved))
                folder.rename(target)
            db.commit()
            print('applied',work)
        else:
            db.rollback()
    except BaseException:
        db.rollback()
        for folder,target,saved in reversed(moves):
            if target.exists():
                target.rename(folder)
            if saved.exists():
                saved.rename(target)
        raise
