"""Small, typed patches to verified linked originals. The second store owns its own receipt."""
import json
from uuid import UUID, uuid5

from fastapi import HTTPException

from ...models.hosting import HostDetail, HostObject, HostOrigin, HostSource, HostState
from ...module_history import checksum, record, verified
from ...routers.campaigns.stage import StageModule
from ...routers.table_data import revision, receipt
from ..library_fs.protection import reserve
from .hosting import generation
from .review import require
from .scene_query import stamp


def identity(db, actor, p, operation):
    return actor.id, generation(db), operation, stamp(p.model_dump(mode="json"))


def prior(db, actor, p, operation):
    return receipt(reserve(db), identity(db, actor, p, operation))


def prepare(db, actor, p, operation):
    store = reserve(db)
    saved = prior(db,actor,p,operation)
    if saved:
        return dict(saved, recover=True), {}
    cid = p.campaign_id
    owner = actor.id
    docs = {}
    diffs = []
    touched = set()
    affected = set()
    def load(mid,digest):
        link = require(db.get(HostSource,(cid,mid)))
        row = require(db.get(HostOrigin,(cid,"module",mid)))
        require(row.active and row.digest==link.digest)
        raw = require(store.execute("SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?",
                                    (owner,mid)).fetchone())[0]
        require(checksum(raw)==digest and verified(store,owner,mid,raw,link.digest,link.revision))
        affected.update(r.campaign_id for r in db.query(HostOrigin).join(HostState,HostOrigin.campaign_id==HostState.campaign_id).filter(
            HostState.owner==owner,HostOrigin.kind=="module",HostOrigin.source_id==mid,HostOrigin.active))
        doc=docs.setdefault(mid,json.loads(raw))
        require(isinstance(doc.setdefault("entries",[]),list))
        source=StageModule.model_validate(doc)
        require(source.id==mid and len({e.id for e in source.entries})==len(source.entries))
        return doc

    if p.action=="chapter":
        base = load(p.target,p.digest) if p.target else {}
        require(p.label.strip())
        mid = str(uuid5(UUID(operation),"chapter"))
        require(not store.execute("SELECT 1 FROM library WHERE owner=? AND kind='modules' AND id=?",
                                  (owner,mid)).fetchone())
        doc = dict(id=mid,title=p.label,system=base.get("system","coc"),entries=[])
        if base.get("storyId"):
            doc["storyId"]=base["storyId"]
        docs = {mid:doc}
        diffs.append(dict(module=mid,name=p.label,story=doc.get("storyId")))
    else:
        require(p.edits)
    for index,edit in enumerate(p.edits):
        if p.action=="chapter":
            require(edit.module_id=="new" and not edit.entry_id)
        else:
            mid = edit.module_id
            doc = load(mid,edit.digest)
        key = edit.entry_id or str(uuid5(UUID(operation),str(index)))
        require((mid,key) not in touched)
        touched.add((mid,key))
        entries = {e["id"]:e for e in doc["entries"]}
        if not edit.entry_id:
            require(key not in entries and edit.kind and edit.name.strip())
            entry = dict(id=key,kind=edit.kind,name=edit.name,text="",secret=True)
            doc["entries"].append(entry)
            before = {}
        else:
            entry = require(entries.get(key))
            require(not edit.kind or edit.kind==entry["kind"])
            before = {k:entry.get(k) for k in ("name","text","when","links","order","plan")}
        if edit.name.strip():
            entry["name"]=edit.name
        for k in ("text","when","order"):
            if getattr(edit,k) is not None:
                entry[k]=getattr(edit,k)
        if edit.links is not None:
            require(all(t in entries for t in edit.links) and len(set(edit.links))==len(edit.links))
            labels = {l["to"]:l.get("label","") for l in entry.get("links") or []}
            entry["links"]=[dict(to=t,label=labels.get(t,"")) for t in edit.links]
        if edit.x is not None or edit.y is not None:
            require(edit.x is not None and edit.y is not None)
            entry["plan"]=dict(x=edit.x,y=edit.y)
        diffs.append(dict(module=mid,entry=key,name=entry["name"],before=before,
                          after={k:entry.get(k) for k in ("name","text","when","links","order","plan")}))
    if p.person:
        require(p.action=="edit_entries" and len(p.edits)==1 and not p.edits[0].entry_id
                and p.edits[0].kind=="人物")
        person = require(db.get(HostObject,(cid,p.person)))
        detail = db.get(HostDetail,(cid,p.person))
        require(person.kind=="person" and (not detail or not detail.module_id))
    return dict(entries=diffs,affected_campaigns=len(affected),person=p.person), docs


def back_link(db, actor, p, result):
    if not p.person:
        return
    cid = p.campaign_id
    row = result["entries"][0]
    detail = db.get(HostDetail,(cid,p.person))
    obj = require(db.get(HostObject,(cid,p.person)))
    require(obj.kind=="person" and (not detail or not detail.module_id))
    if not detail:
        detail = HostDetail(campaign_id=cid,id=p.person)
        db.add(detail)
    detail.module_id=row["module"]
    detail.entry_id=row["entry"]
    detail.digest=result["versions"][row["module"]]
    obj.revision+=1
    db.flush()


def save(db,actor,p,operation):
    store = reserve(db)
    result, docs = prepare(db,actor,p,operation)
    owner=actor.id
    if docs:
        rev=revision(store,owner)
        versions={}
        for mid,doc in docs.items():
            raw=json.dumps(doc,ensure_ascii=False)
            pins = [(r.digest,0) for r in db.query(HostOrigin).join(HostState,HostOrigin.campaign_id==HostState.campaign_id).filter(
                HostState.owner==owner,HostOrigin.kind=="module",HostOrigin.source_id==mid)]
            if pins:
                try:
                    record(store,owner,mid,rev,raw,pins)
                except (KeyError,ValueError,TypeError,AttributeError) as exc:
                    raise HTTPException(409,"Recheck source history") from exc
            store.execute("INSERT OR REPLACE INTO library VALUES(?, 'modules', ?, ?)",(owner,mid,raw))
            versions[mid]=checksum(raw)
        result.update(versions=versions,revision=rev+1,request_id=operation)
        store.execute("INSERT OR REPLACE INTO revisions VALUES (?,?)",(owner,rev+1))
        store.execute("""CREATE TABLE IF NOT EXISTS save_receipts(
            owner TEXT,generation TEXT,request_id TEXT,fingerprint TEXT NOT NULL,result TEXT NOT NULL,
            PRIMARY KEY(owner,generation,request_id))""")
        store.execute("INSERT INTO save_receipts VALUES(?,?,?,?,?)",
                      (*identity(db,actor,p,operation),json.dumps(result)))
        store.commit()
        store.execute("BEGIN IMMEDIATE")
    for mid,digest in result["versions"].items():
        row = require(store.execute("SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?",
                                    (owner,mid)).fetchone())
        require(verified(store,owner,mid,row[0],digest,result["revision"]))
    back_link(db,actor,p,result)
    return result
