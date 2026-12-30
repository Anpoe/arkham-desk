"""Approved event history and guest inventory use the same play records as the desk."""
from uuid import UUID, uuid5
from unicodedata import normalize

from fastapi import HTTPException, Response
from sqlalchemy.orm import Session

from ...clock import utcnow_naive
from ...models import Character
from ...models.hosting import HostRecord, HostSession, HostState
from ...routers.campaigns import episodes
from ...routers.campaigns.field_log import FieldChange, GuestProfile, ItemMove, decode
from ...routers.campaigns.party_inventory import party_inventory, apply_move
from ...routers.characters import core as cards
from .hosting import generation
from .preparation_sources import catalog
from .review import effects, require
from .scene_query import source_rows, stamp


def _item_name(value):
    return " ".join(normalize("NFKC", value).casefold().split())


def events(db,owner,cid):
    history = [v for _,e in effects(db,owner,cid) for v in e.get("events",[])]
    replaced = {v["corrects"]:v["id"] for v in history if v.get("corrects")}
    records = play_records(db,cid)
    undone = {decode(r.body).undo for r in records if r.kind=="change"}
    for e in sorted(history,key=lambda v:(v["session_number"],v["recorded"])):
        yield dict(e, superseded_by=replaced.get(e["id"]), reversed=e["id"] in undone)


def play_records(db,cid):
    return db.query(HostRecord).join(HostSession,HostRecord.session_id==HostSession.id).filter(
        HostSession.campaign_id==cid).order_by(HostRecord.recorded,HostRecord.id).all()


def ledger(db,user,p,operation,write=False):
    cid = p.campaign_id
    session = require(db.query(HostSession).filter_by(campaign_id=cid,id=p.session_id).first())
    records = play_records(db,cid)
    by_id = {n.id:n for n in records}
    party = {x.id:x for x in party_inventory(db,user.id,cid,records)}
    objects,_ = catalog(db,user.id,cid)
    people = {k:o.label for k,o in objects.items() if o.kind=="person"}
    people.update({k:m.name for k,m in party.items()})
    history = list(events(db,user.id,cid))
    signatures = {s for e in history for s in (e["signature"],e.get("original_signature")) if s}
    active = {e["id"]:e for e in history if not e["superseded_by"] and not e["reversed"]}
    outcome = []
    skipped = []
    changes = [r for r in reversed(records) if r.kind=="change"]
    cancelled = {decode(r.body).undo for r in changes}
    moves = [(x,decode(x.body).move) for x in changes if x.id not in cancelled and decode(x.body).move]
    touched=set()

    def conflict(lot):
        holders=[dict(id=x.id,name=x.name,quantity=item.quantity) for x in party.values()
                 for item in x.items if item.lot==lot]
        latest=next((x.id for x,move in moves if move.lot==lot),None)
        raise HTTPException(409,dict(reason="laterTransfer",holders=holders,lot=lot,latest=latest))

    def append(rid,body,change=None):
        now = utcnow_naive()
        if change:
            apply_move(db,user.id,cid,change,changes)
            body = change.model_dump_json(exclude_none=True)
        row = HostRecord(id=rid,session_id=session.id,kind="change" if change else "append" if session.ended else "note",
                         body=body,occurred=session.started if session.ended else now,recorded=now)
        db.add(row)
        db.flush()
        if change:
            changes.insert(0,row)
        return now.isoformat()

    for i,m in enumerate(p.memories):
        require(m.quote.strip() and m.text.strip())
        record = by_id.get(m.source)
        require((record and record.session_id==session.id and
                 (m.quote in record.body if record.kind!="change" else
                  any(m.quote in v for v in (decode(record.body).result,decode(record.body).detail))))
                or (m.source.startswith("external:") and m.source[9:].strip()),"Check evidence and original wording")
        require(not m.uncertainty or m.kind in ("testimony","guess","uncertain","plan","fiction"),
                "Unresolved proposals cannot update facts")
        require(not m.settled_record or (m.settled_record in by_id and by_id[m.settled_record].kind=="change"
                and by_id[m.settled_record].session_id==session.id and m.kind=="fact"),"Reference an existing result")
        require(m.kind!="void" or m.corrects)
        if m.kind not in ("gain","transfer"):
            require(not any((m.sender,m.recipient,m.item,m.lot)), "Only explicit item movements can change ownership")
        participants=list(dict.fromkeys([*m.people,*filter(None,[m.sender,m.recipient])]))
        require(set(participants+m.known_to)<=people.keys(),"Check participants in this campaign")
        for key,kind in ((m.location,"place"),(m.scene,"scene")):
            if key:
                require(key in objects and objects[key].kind==kind and objects[key].status!="unavailable")
        if m.location and m.scene:
            require(objects[m.scene].parent==m.location)
        if m.kind in ("gain","transfer"):
            # Retelling a movement must not re-issue it even if the prose changes.
            signature = stamp([session.id,m.source,m.quote.strip(),m.kind,m.item.strip(),
                               m.lot,m.sender,m.recipient])
        else:
            signature = stamp([session.id,m.source,m.quote.strip(),m.kind,sorted(participants),
                               m.corrects,m.settled_record," ".join(m.text.split())])
        if signature in signatures:
            skipped.append(i)
            continue
        if m.kind in ("gain","transfer"):
            # A play change is already a committed result, including voided changes.
            # A pasted copy of a recorded movement is evidence of that same result.
            settled=record if record and record.kind=="change" else next((
                row for row in changes if row.session_id==session.id
                and (action:=decode(row.body)).move and _item_name(action.name)==_item_name(m.item)
                and (m.quote.strip() in (action.result.strip(),action.detail.strip())
                     or (action.move.recipient == m.recipient and
                         ((m.kind == "gain") or
                          (m.kind == "transfer" and action.move.sender == m.sender
                           and action.move.lot == m.lot))))),None)
            if settled:
                raise HTTPException(409,dict(reason="alreadySettled",settled_record=settled.id,
                    next="Use kind=fact with settled_record set to this ID. Omit movement fields. For a separate delivery, record it at the table first."))
        signatures.add(signature)
        rid=str(uuid5(UUID(operation),signature))
        prior=None
        impacts=[]
        if m.corrects:
            prior=require(active.pop(m.corrects,None),"Check the latest correction")
            require(prior["session_id"]==session.id and m.reason.strip())
            impacts = [h["id"] for h in active.values() if h["session_number"]>=session.number
                       and set(prior["people"])&set(h["people"])]
            if prior["kind"] in ("gain","transfer"):
                require(m.kind=="void","Reverse an item movement before replacing it")
                require(prior["lot"] not in touched)
                touched.add(prior["lot"])
                latest=next((x.id for x,move in moves if move.lot==prior["lot"]),None)
                if latest!=prior["id"]:
                    conflict(prior["lot"])
        movement=None
        scene=objects.get(m.scene or m.location)
        where=dict(scene_key=scene.id if scene else "free",scene_name=scene.label if scene else "—")
        if m.kind in ("gain","transfer"):
            require(m.item.strip() and m.recipient in party and party[m.recipient].schema_ref=="guest",
                    "Sheet changes require separate authorization")
            require(not m.corrects and not m.settled_record)
            if m.kind=="gain":
                require(not m.sender and not m.lot and not any(
                    h["kind"]=="gain" and h["quote"]==m.quote and h["item"]==m.item for h in active.values()))
                lot=rid
                key="recap:"+lot
            else:
                require(m.sender in party and m.sender!=m.recipient and party[m.sender].schema_ref=="guest")
                owned=next((x for x in party[m.sender].items if x.lot==m.lot),None)
                if not owned or owned.quantity<m.quantity or owned.name!=m.item:
                    conflict(m.lot)
                lot,key=owned.lot,owned.key
                if any(x.session_id!=session.id and db.get(HostSession,x.session_id).number>session.number
                       for x,move in moves if move.lot==lot):
                    conflict(lot)
            require(lot not in touched, "Review movements of one lot in order")
            touched.add(lot)
            movement=FieldChange(version=1,category="item",key=key,name=m.item,result=m.text,detail=m.quote,
                                 move=ItemMove(lot=lot,operation="transfer" if m.sender else "gift",
                                               quantity=m.quantity,sender=m.sender,recipient=m.recipient),**where)
        elif m.kind=="void" and prior["kind"] in ("gain","transfer"):
            movement=FieldChange(version=1,category="undo",key=rid,name=prior["item"],result=m.text,
                                 detail=m.reason,undo=prior["id"],**where)
        entry=m.model_dump()
        entry.update(id=rid,session_id=session.id,session_number=session.number,signature=signature,
                     people=participants,names=[people[k] for k in participants],
                     known_names=[people[k] for k in m.known_to], affected=impacts,
                     place_name=objects[m.location].label if m.location else "",
                     scene_name=objects[m.scene].label if m.scene else "", index=i,
                     previous=prior["text"] if prior else None)
        if movement and movement.move:
            entry["lot"]=movement.move.lot
            entry["from_name"]=people.get(m.sender)
            entry["to_name"]=people[m.recipient]
        if write:
            entry["recorded"]=append(rid,f"[{m.kind}] {m.text}",movement)
        outcome.append(entry)
    return dict(events=outcome,skipped=skipped)


def branch_view(db,user,scope):
    cid=scope[2]
    valid = {r["id"] for r in source_rows(db,user.id,cid,[]) if r["kind"]=="module"}
    ids={key for key in (scope[4],scope[7]) if key}
    require(ids)
    state=db.get(HostState,cid)
    view, keys = episodes.read_authorized(db,user,cid,scope[1],state.revision,valid,ids)
    lines = []
    common = set()
    if len(ids)==2:
        common=set(k for (bid,_),k in keys.items() if bid==scope[4]) & set(
            k for (bid,_),k in keys.items() if bid==scope[7])
    for branch in view.branches:
        for line in branch.lines:
            lines.append(dict(**line.model_dump(),branch=branch.id,version=branch.version,
                              title=branch.title,common=keys[branch.id,line.index] in common))
    return lines,[r.model_dump() for r in view.history if r.branch in ids],ids-{b.id for b in view.branches}


def card_rows(db,user,scope):
    templates=cards._usable_schemas(db,user.id)
    for key,template in templates.items():
        yield dict(kind="schema",id=key,name=template.name,version=template.version,
                   fields=list(cards._validated_document(template).get("fields",{})))
    for k,key,_ in scope[5]:
        if k!="card":
            continue
        card = require(db.query(Character).filter_by(id=key,user_id=user.id,status="active").first())
        schema = templates.get(card.schema_ref)
        version = schema.version if schema else None
        yield dict(kind="card",id=card.id,name=card.name,schema=card.schema_ref,version=version,
                   data=card.data,affected_campaigns=len(card.campaign_ids),
                   digest=stamp([card.id,card.name,card.data,card.campaign_ids,version]))


def plan(db,user,p,scope,operation):
    cid=p.campaign_id
    if p.action=="recap":
        return ledger(db,user,p,operation)
    if p.action=="guest":
        session=require(db.query(HostSession).filter_by(campaign_id=cid,id=p.session_id,open_slot=1).first())
        require(p.label.strip() and len(p.body)<=2500)
        require(not any(m.name.strip().casefold()==p.label.strip().casefold() for m in
                        party_inventory(db,user.id,cid,play_records(db,cid))))
        return dict(name=p.label,session=session.number)
    if p.action=="excerpt":
        lines,_,_=branch_view(db,user,scope)
        chosen=[x for x in lines if x["branch"]==p.target and x["version"]==p.digest and p.first<=x["index"]<=p.last]
        require(chosen and chosen[0]["index"]==p.first and chosen[-1]["index"]==p.last
                and all(r["known"] for r in chosen) and not all(r["adopted"] for r in chosen))
        require(db.query(HostSession).filter_by(id=p.session_id,campaign_id=cid).first())
        return dict(name=chosen[0]["title"],excerpt=chosen)
    rows=list(card_rows(db,user,scope))
    before={}
    if p.action=="card_update":
        row=require(next((r for r in rows if r["kind"]=="card" and r["id"]==p.target and r["digest"]==p.digest),None))
        schema=row["schema"]
        before=row["data"]
        require(not p.label and p.fields)
    else:
        require(p.label.strip())
        schema=p.target
        row=dict(name=p.label,affected_campaigns=0)
    template=require(cards._schema_for(db,user.id,schema))
    document=cards._validated_document(template)
    patch={x.field:x.value for x in p.fields}
    require(len(patch)==len(p.fields) and set(patch)<=document["fields"].keys())
    require(all(not k.startswith("_") for k in patch))
    normalized=cards._coerce_all(document,patch)
    require(normalized==patch,"Check field values against the current sheet template")
    return dict(name=row["name"],schema=schema,version=template.version,affected_campaigns=row["affected_campaigns"],
                fields=[dict(field=k,before=before.get(k),after=v) for k,v in patch.items()])


def apply(db,user,p,scope,operation):
    if p.action=="recap":
        data=ledger(db,user,p,operation,True)
        require(data["events"],"No new events")
        db.get(HostState,p.campaign_id).revision+=1
        return data
    if p.action=="guest":
        from ...routers.campaigns.play import PlayAction, play_action
        guest="guest:"+operation
        change=FieldChange(version=1,category="person",key=guest,name=p.label,scene_key="free",scene_name="—",
                           result=p.label,detail=p.body,guest=GuestProfile())
        play_action(p.campaign_id,PlayAction(actor=user.id,generation=generation(db),request_id=operation,
                    revision=p.revision,session_id=p.session_id,action="change",body=change.model_dump_json()),user,db)
        return None
    if p.action=="excerpt":
        episodes.append_excerpt(p.campaign_id,episodes.Adopt(actor=user.id,generation=generation(db),request_id=operation,
            revision=p.revision,session=p.session_id,branch=p.target,version=p.digest,first=p.first,last=p.last),Response(),user,db)
        return None
    changes=plan(db,user,p,scope,operation)
    patch={f.field:f.value for f in p.fields}
    with Session(bind=db.connection(),join_transaction_mode="create_savepoint") as tx:
        if p.action=="card_create":
            card=cards.create_character(cards.CharacterCreate(schema_ref=p.target,name=p.label,data=patch),user,tx)
        else:
            card=cards.update_character(p.target,cards.CharacterUpdate(data=patch),user,tx)
        changes["card_id"]=card["id"]
    db.expire_all()
    db.get(HostState,p.campaign_id).revision+=1
    return changes
