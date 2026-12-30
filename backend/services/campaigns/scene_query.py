"""Read-only campaign projection. Match by names, traverse by scoped identities only."""
from collections import defaultdict
from hashlib import sha256
import json
import sqlite3

from fastapi import HTTPException
from sqlalchemy import text

from ...models import Book, CampaignResource, WikiPage
from ...models.hosting import (
    HostAppearance, HostMeeting, HostObject, HostOrigin, HostPreparationNote,
    HostRecord, HostSession, HostSource,
)
from ...module_history import checksum
from ...routers.campaigns.field_log import decode
from ...routers.campaigns.origins import resolve as origin
from ...routers.campaigns.party_inventory import party_inventory
from ...routers.campaigns.stage import _read_module
from ...routers.campaigns.wiki import list_pages
from ..library_fs.constants import LibraryFSError
from ..library_fs.protection import reserve
from .preparation_sources import catalog


def stamp(data):
    return sha256(json.dumps(data, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def clipped(value, size=140):
    return value if len(value) <= size else value[:size] + "…"


def names(row):
    return [row["name"], *row.get("aliases", [])]


def scoped_books(db, user, cid, refs, gaps,only=None):
    books = {r["id"]: (r["digest"], 1) for r in refs if r["kind"] == "book"}
    for r in db.query(HostOrigin).filter_by(campaign_id=cid,kind="book",active=True):
        if db.query(CampaignResource).filter_by(campaign_id=cid,resource_type="book",resource_id=r.source_id).first():
            books[r.source_id]=(r.digest,r.page)
        else:
            gaps.append(dict(kind="book",id=r.source_id,reason="link_missing"))
    for key, (digest, page) in books.items():
        if only is not None and key!=only:
            continue
        try:
            src = origin(db, user, "book", key, page)
            if src.digest != digest:
                gaps.append(dict(kind="book", id=key, reason="edition_changed", repair="Recheck in campaign sources"))
                continue
        except HTTPException:
            gaps.append(dict(kind="book", id=key, reason="unavailable"))
            continue
        book = db.get(Book, key)
        stale=bool(book.content_hash and book.content_hash!=digest)
        yield dict(id=key, name=src.title, digest=digest, page=page, pages=book.page_count,
                   scan="edition_changed" if stale else "failed" if book.index_failed else "pending" if book.ocr_pending
                   else "indexed" if book.indexed else "not_indexed")


def wiki_rows(db, user, cid):
    allowed = {r["id"] for r in list_pages(cid, False, False, user, db)}
    for row in db.query(WikiPage).filter_by(campaign_id=cid).order_by(WikiPage.id):
        if row.id in allowed:
            yield dict(kind="wiki", id=row.id, name=row.title, body=row.body or "",
                       digest=stamp([row.id, row.title, row.body, row.updated_at]))


def available_packs(db,user):
    from ..characters import compendium
    packs={}
    for sid in compendium.systems_with_packs(db):
        try:
            system=compendium.readable_system(db,sid,user)
        except HTTPException:
            continue
        comp=compendium.load(db,system,user.id)
        for pack in comp.packs:
            packs.setdefault(pack.id,(pack,comp))
    return packs


def rule_rows(db,user,query="",target=None,packs=None):
    from ...models.content import ContentEntry, ContentPack
    from ..characters import compendium
    if packs is None:
        packs=available_packs(db,user)
    rows = db.query(ContentEntry, ContentPack).join(ContentPack, ContentEntry.pack_id == ContentPack.id)
    rows = rows.filter(ContentPack.id.in_(list(packs)))
    if target:
        rows = rows.filter(ContentEntry.id == target)
    if query:
        rows = rows.filter(ContentEntry.name.icontains(query, autoescape=True))
    rank={key:i for i,key in enumerate(packs)}
    for e, pack in sorted(rows,key=lambda x:(x[0].name,rank[x[1].id],x[0].id)):
        comp=packs[pack.id][1]
        row=compendium.CatalogRow(id=e.id,entry_id=e.entry_id,source=e.source,name=e.name,
                                  data=e.data or {},content_type=e.content_type,schema_id=e.schema_id,
                                  origin=pack.pack_id)
        definition=compendium._primary_definition(comp,e.content_type,[row])
        data=compendium._serialize(comp,row,definition)["data"]
        yield dict(kind="rule", id=e.id, name=e.name, system=e.schema_id, category=e.content_type,
                   entry_id=e.entry_id,pack_id=pack.pack_id,priority=rank[pack.id],
                   pack=pack.name, version=pack.version, attribution=pack.attribution, data=data,
                   digest=stamp([e.id, pack.version, data, e.name]))


def source_rows(db, owner, cid, gaps):
    # Only material reached via an active use relation. Never serialize the whole document.
    for link in db.query(HostSource).filter_by(campaign_id=cid).order_by(HostSource.module_id):
        mid = link.module_id
        ref = db.get(HostOrigin, (cid, "module", mid))
        if not ref or not ref.active:
            continue
        try:
            store = reserve(db)
            module = ref.digest == link.digest and _read_module(store, owner, mid, link.digest, link.revision)
            if not module:
                raise ValueError()
            raw = store.execute("SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?",
                                (owner, mid)).fetchone()[0]
            doc = json.loads(raw)
            digest = checksum(raw)
            former = defaultdict(set)
            if digest != ref.digest:
                for (old,) in store.execute(
                    "SELECT body FROM module_history WHERE owner=? AND id=? AND rev>? ORDER BY rev DESC",
                    (owner, mid, link.revision),
                ):
                    for entry in json.loads(old).get("entries", []):
                        if isinstance(entry.get("name"), str):
                            former[entry["id"]].add(entry["name"])
                    if checksum(old) == ref.digest:
                        break
            yield dict(kind="module", id=mid, name=module.title, digest=digest,
                       story=doc.get("storyId"), system=module.system)
            for entry, data in zip(module.entries, doc.get("entries") or [], strict=True):
                aliases = data.get("aliases")
                if isinstance(aliases, list):
                    former[entry.id].update(s for s in aliases if isinstance(s,str))
                yield dict(kind="entry", module=mid, title=module.title, id=entry.id,
                           name=entry.name, category=entry.kind, aliases=sorted(former[entry.id] - {entry.name}),
                           source=dict(module_id=mid, entry_id=entry.id, digest=digest),
                           entry=entry.model_dump(by_alias=True, exclude_none=True))
            for a in module.assets:
                if a.kind in ("book","map","gallery"):
                    yield dict(kind="asset", module=mid, id=a.id, name=a.title,
                               reference=a.model_dump(exclude_none=True))
        except (LibraryFSError, sqlite3.Error, ValueError, KeyError, TypeError, AttributeError):
            gaps.append(dict(kind="module", id=mid, reason="unverified", repair="Check or relink this original"))


def summary(rows, query, target, focus, place):
    by_id = {r["id"]: r for r in rows if r["kind"] in ("person","place","scene")}
    locations = [r for r in rows if r["kind"] in ("scene", "place") or
                 (r["kind"] == "entry" and r["category"] in ("场景","地点") and not r.get("object_id"))]
    needle = query.strip().casefold()
    if target:
        selected = [r for r in locations if target in (r["id"], r["locator"])]
    elif needle:
        exact = [r for r in locations if any(needle == s.casefold() for s in names(r))]
        selected = exact or [r for r in locations if any(needle in s.casefold() for s in names(r))]
    else:
        selected = [by_id[focus or place]] if (focus or place) in by_id else []
    groups = defaultdict(list)

    def brief(r):
        return dict(id=r["id"], name=clipped(r["name"]), kind=r["kind"], locator=r["locator"])

    def group(key, row):
        groups[key].append(row)

    def pack(key):
        values = groups[key]
        return dict(items=values[:10], total=len(values), complete=len(values)<=10)

    ids = set()
    entries = set()
    if len(selected) == 1:
        root = selected[0]
        ids.add(root["id"])
        ids.update(o["id"] for o in by_id.values() if o.get("parent") == root["id"])
        for obj in [root, *(by_id[k] for k in sorted(ids) if k in by_id and k != root["id"])]:
            if obj.get("source"):
                entries.add((obj["source"]["module_id"], obj["source"]["entry_id"]))
    for kind in ("场景", None):
        # Expand a place to scenes, then one hop from those scenes, in either direction.
        linked = set()
        for row in rows:
            if row["kind"] != "entry":
                continue
            mid, eid = row["module"], row["id"]
            for link in row["entry"].get("links", []):
                if (mid, eid) in entries:
                    linked.add((mid, link["to"]))
                if (mid, link["to"]) in entries:
                    linked.add((mid, eid))
        entries.update((r["module"],r["id"]) for r in rows if r["kind"]=="entry"
                       and (not kind or r["category"]==kind) and (r["module"], r["id"]) in linked)
    ids.update(r["object_id"] for r in rows if r.get("object_id") and (r["module"],r["id"]) in entries)
    seen = {r["person"] for r in rows if r["kind"]=="meeting"}
    scenes = {json.dumps([mid, eid], ensure_ascii=False, separators=(",",":")) for mid, eid in entries}
    scenes.update(json.dumps([None,k],separators=(",",":")) for k in ids)
    for row in rows:
        k = row["kind"]
        if k=="appearance" and row["scene"] in ids:
            group("cast", dict(**brief(row), person=row["person"], scene=row["scene"],
                               purpose=clipped(row["purpose"]), met_in_campaign=row["person"] in seen))
        elif k=="scene" and row["id"] in ids:
            group("scenes", brief(row))
        elif k=="entry" and (row["module"], row["id"]) in entries:
            section = {"场景":"scenes","人物":"candidates","怪物":"monsters","物品":"items","宝藏与物品":"items","道具":"items",
                       "装备":"items","规则":"rules"}.get(row["category"],"sources")
            if not (section=="scenes" and row.get("object_id")):
                group(section, dict(**brief(row), category=row["category"], module=row["module"],
                                    page=row["entry"].get("page"), excerpt=clipped(row["entry"].get("text",""))))
        elif k=="asset" and (row["module"],row["reference"].get("entryId")) in entries:
            group("sources", brief(row))
        elif k=="citation" and (row["target"] in ids or any(
            a["kind"]=="appearance" and a["scene"] in ids and a["person"]==row["target"] for a in rows)):
            group("sources",dict(**brief(row),page=row["page"],purpose=row["purpose"],source_status=row["source_status"]))
        elif k=="note" and row.get("target") in ids:
            group("notes", brief(row))
        elif k=="task" and not row.get("completed_in"):
            group("tasks", brief(row))
        elif k=="change" and not row["cancelled"] and row["change"]["scene_key"] in scenes | ids:
            group("events", dict(**brief(row), result=clipped(row["change"]["result"])))
        elif k=="memory" and not row["reversed"] and not row["superseded_by"] and (
                row["location"] in ids or row["scene"] in ids):
            group("events" if row["category"]=="fact" else "notes",dict(**brief(row),category=row["category"]))
        elif k in ("member","book","module","reference","pack"):
            group({"member":"party","pack":"rules"}.get(k,"sources"), brief(row))
    return dict(match="unique" if len(selected)==1 else "ambiguous" if selected else "no_match",
                choices=[brief(r) for r in selected[:10]], total_choices=len(selected),
                actual=brief(by_id[place]) if place in by_id else None,
                preparation=brief(by_id[focus]) if focus in by_id else None,
                **{k:pack(k) for k in ("scenes","cast","candidates","monsters","items","rules",
                                       "tasks","events","notes","sources","party")})


def project(db, user, scope, args, result):
    cid = result["campaign_id"]
    caps = scope[6]
    refs = db.info.get("personal_refs", []) if scope[5] else []
    gaps = []
    if args.section=="page" or (args.section=="detail" and (args.target or "").startswith("page/")):
        if "sources" not in caps:
            raise HTTPException(403,"Book pages not granted. Check Campaign → Host connections.")
        first,last,key=args.page,args.last_page or args.page,args.target
        if args.section=="detail":
            key,_,number=args.target[5:].partition("/")
            if not number.isdecimal() or len(number)>7 or not int(number):
                raise HTTPException(404,"Check page locator")
            first=last=int(number)
        if not key or last<first or last-first>=20:
            raise HTTPException(422,"Specify a book ID and 1–20 pages in order")
        book=next(scoped_books(db,user,cid,refs,gaps,only=key),None)
        if not book:
            raise HTTPException(404,"Recheck book access, edition and source link")
        if book["scan"]=="edition_changed":
            raise HTTPException(409,"The index is from another edition. Rescan in Library.")
        pages=db.execute(text("SELECT page_number,content FROM book_pages WHERE book_id=:id "
            "AND page_number BETWEEN :first AND :last ORDER BY page_number"),dict(id=key,first=first,last=last))
        rows=[dict(kind="page",name=book["name"],id=f"{key}/{n}",book=key,page=n,body=body,
                   digest=book["digest"],locator=f"page/{key}/{n}") for n,body in pages if body]
        if not rows:
            raise HTTPException(404,"No indexed text on these pages. Check the scan in Library.")
        missing=sorted(set(range(first,last+1))-{r["page"] for r in rows})
        token=stamp([cid,args.section,book,first,last,rows])
        if args.offset or args.snapshot and token!=args.snapshot:
            raise HTTPException(409,"Restart with the exact page range")
        result.update(section=args.section,items=rows,book=book,total=len(rows),returned=len(rows),
                      complete=not missing,missing_pages=missing,snapshot=token,next_offset=None)
        return result
    rows = []
    def add(row):
        row["locator"] = stamp([row["kind"], row.get("module"), row["id"]])[:32]
        rows.append(row)

    objects, _ = catalog(db, user.id, cid)
    persisted = {x.id:x.label for x in db.query(HostObject).filter_by(campaign_id=cid)}
    bound = {}
    for obj in objects.values():
        row = dict(**obj.model_dump(), name=obj.label, aliases=[])
        if obj.source and obj.status=="linked":
            bound[obj.source.module_id, obj.source.entry_id] = row
            if persisted[obj.id] != obj.label:
                row["aliases"].append(persisted[obj.id])
        add(row)
    for row in source_rows(db, user.id, cid, gaps):
        obj = bound.get((row.get("module"), row["id"]))
        if obj and row["kind"]=="entry":
            row["object_id"] = obj["id"]
            obj["aliases"] = sorted(set(obj["aliases"] + row["aliases"]))
        add(row)
    for r in refs:
        add(dict(kind="reference", name=r["title"], id=r["id"], reference=r))
    from .review import citation_view
    if "sources" in caps:
        for c in citation_view(db,user,cid,objects,scope):
            add(dict(kind="citation",**c))
    if "organize" in caps:
        from ...models import Bookmark, Favorite
        books = {r["id"] for r in scoped_books(db,user,cid,refs,gaps)}
        maps = {r["id"] for r in refs if r["kind"]=="map"}
        for bm in db.query(Bookmark).filter(Bookmark.user_id==user.id,Bookmark.book_id.in_(books)):
            add(dict(kind="bookmark",id=bm.id,book=bm.book_id,page=bm.page_number,
                     name=bm.label or str(bm.page_number),body=bm.notes or ""))
        for fav in db.query(Favorite).filter_by(user_id=user.id):
            if fav.item_id in {"map":maps,"book":books}.get(fav.item_type,set()):
                add(dict(kind="favorite",id=fav.id,name=fav.item_type,resource=fav.item_id))
    for a in db.query(HostAppearance).filter_by(campaign_id=cid):
        add(dict(kind="appearance", id=a.scene+"/"+a.person, scene=a.scene, person=a.person,
                 name=objects[a.person].label, purpose=a.purpose, revision=a.revision))
    for m in db.query(HostMeeting).filter_by(campaign_id=cid):
        add(dict(kind="meeting", id=m.id, person=m.person, session=m.session_id, place=m.place, name=m.label))
    for n in db.query(HostPreparationNote).filter_by(campaign_id=cid):
        add(dict(kind="note", id=n.id, name=clipped(n.body), body=n.body, target=n.target))
    records = db.query(HostRecord).join(HostSession, HostRecord.session_id == HostSession.id).filter(
        HostSession.campaign_id == cid).order_by(HostRecord.recorded, HostRecord.id).all()
    changes = {n.id:decode(n.body).model_dump() for n in records if n.kind=="change"}
    undone = {x["undo"] for x in changes.values() if x.get("undo")}
    for n in reversed(records):
        change = changes.get(n.id)
        add(dict(kind=n.kind if change or n.kind=="task" else "record", id=n.id, session=n.session_id,
                 name=change["name"] if change else clipped(n.body), body=n.body, completed_in=n.completed_in,
                 change=change, cancelled=n.id in undone))
    for m in party_inventory(db,user.id,cid,records):
        add(dict(kind="member", **m.model_dump()))
    if "memory" in caps:
        from .memory import events
        for event in events(db,user.id,cid):
            add(dict(event,kind="memory",category=event["kind"],name=event["text"]))
    for s in db.query(HostSession).filter_by(campaign_id=cid).order_by(HostSession.number.desc()):
        add(dict(kind="session", id=s.id, name=f"#{s.number}", body=s.summary, plan=s.plan,
                 ended=bool(s.ended), place=s.place))
    if scope[4] and args.section in ("search","detail"):
        try:
            from .memory import branch_view
            lines,_,missing=branch_view(db,user,scope)
            for t in lines:
                add(dict(kind="turn",id=f"{t['branch']}/{t['index']}",name=f"{t['role']} #{t['index']}",
                         body=t["text"],branch=t["branch"],version=t["version"],adopted=t["adopted"]))
            gaps.extend(dict(kind="branch",id=k,reason="unavailable") for k in sorted(missing))
        except (HTTPException,LibraryFSError, sqlite3.Error, ValueError, TypeError, KeyError, AttributeError):
            gaps.append(dict(kind="branch",reason="unavailable"))
    if ("wiki" in caps or "wiki_only" in caps) and args.section != "scene":
        for r in wiki_rows(db,user,cid):
            add(r)
    if "rules" in caps:
        packs=available_packs(db,user)
        for pack,_ in packs.values():
            add(dict(kind="pack", id=pack.id, name=pack.name, system=pack.schema_id, version=pack.version))
        detail=args.section=="detail" and args.target and args.target.startswith("rule/")
        if args.section == "rules" or (args.section=="search" and (args.query or args.kind=="rule")) or detail:
            for r in rule_rows(db,user,args.query,args.target[5:] if detail else args.target,packs):
                add(r)
                rows[-1]["locator"]="rule/"+r["id"]
    if "tags" in caps:
        from ..tag_service import display_tags_for_resource
        for kind,resources in (("book", scoped_books(db,user,cid,refs,gaps)),
                               ("map",(x for x in refs if x["kind"]=="map"))):
            for r in resources:
                add(dict(kind="tags",id=kind+"/"+r["id"],name=r.get("name") or r["title"],
                         tags=display_tags_for_resource(db,kind,r["id"])))
    if "sources" in caps:
        for book in scoped_books(db,user,cid,refs,gaps):
            add(dict(kind="book", **book))
            if args.section!="search" or not args.query or args.kind and args.kind!="page":
                continue
            if book["scan"]=="edition_changed":
                gaps.append(dict(kind="book",id=book["id"],reason="Rescan changed edition in Library"))
                continue
            sql = "SELECT page_number,content FROM book_pages WHERE book_id=:id"
            pages = db.execute(text(sql+" ORDER BY page_number"), {"id":book["id"]})
            count = 0
            for number, content in pages:
                if not content:
                    continue
                count += 1
                if args.query.casefold() not in content.casefold():
                    continue
                add(dict(kind="page",name=book["name"], id=f"{book['id']}/{number}", book=book["id"],
                         digest=book["digest"], page=number, body=content))
                rows[-1]["locator"] = "page/"+rows[-1]["id"]
            if count != book["pages"]:
                gaps.append(dict(kind="book", id=book["id"], text_pages=count,
                                 reason="Partial index. Inspect the scan in Library."))
    for cap in ("wiki","sources","rules"):
        if cap not in caps and not (cap=="wiki" and "wiki_only" in caps):
            gaps.append(dict(kind=cap,reason="not_granted"))
    expand = "Use detail with target=locator. Use search with query or kind for more."
    if "sources" in caps:
        expand += " For indexed book text use page with target=book ID and page."
    if "rules" in caps:
        expand += " For rules use rules with query."
    result.update(uncovered=gaps, section=args.section, expand=expand)
    if args.section=="scene":
        result.update(summary(rows,args.query,args.target,result["focus"],result["place"]))
        result["next"] = {"ambiguous":"Use scene with target=locator to disambiguate. No changes.",
                          "no_match":"Try a shorter name or search with kind=place, scene or entry.",
                          "unique":expand}[result["match"]]
        return result
    if args.section=="rules" and "rules" not in caps:
        raise HTTPException(403,"Not granted. Select this scope in 战役 → 主持连接 / Campaign → Host connections.")
    if args.section=="detail":
        rows = [r for r in rows if r["locator"]==args.target]
    elif args.section=="rules":
        rows = [r for r in rows if r["kind"]=="rule"]
    else:
        q = args.query.strip().casefold()
        rows = [r for r in rows if (not args.kind or r["kind"]==args.kind) and
                (not q or q in json.dumps(r, ensure_ascii=False).casefold())]
        rows.sort(key=lambda r:(not any(q==n.casefold() for n in names(r)),r["name"],r.get("priority",0),r["locator"]))
    if args.section=="detail" and not rows:
        raise HTTPException(404,"No available text or object here. Recheck scope, edition and indexing.")
    token = stamp([cid, args.section, args.target, args.page, args.query, args.kind, rows,gaps])
    if (args.snapshot or args.offset) and token!=args.snapshot:
        raise HTTPException(409,"Search changed. Restart without offset, snapshot or revision.")
    batch = rows[args.offset:args.offset+20]
    if args.section=="search":
        batch = [dict(kind=r["kind"], id=r["id"], name=clipped(r["name"]), locator=r["locator"],
                      source_status=r.get("source_status"),
                      aliases=r.get("aliases",[])[:8], module=r.get("module"), page=r.get("page"),
                      book=r.get("book"), excerpt=clipped(r.get("body") or r.get("entry",{}).get("text","")))
                 for r in batch]
    result.update(snapshot=token, total=len(rows), items=batch, returned=len(batch),
                  next_offset=args.offset+20 if len(rows)>args.offset+20 else None)
    return result
