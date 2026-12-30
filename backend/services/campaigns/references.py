"""Extra reference identities explicitly selected in the signed-in app."""
from hashlib import sha256
from pathlib import Path
from fastapi import HTTPException
from ...models import Character, GenericMap
from ..media.access import assert_media_access
from ..library_fs.paths import assert_not_linked, safe_join
from ..library_fs.constants import LibraryFSError

def card_info(row):
    return dict(kind="card", id=row.id, title=row.name, system=row.schema_ref)

def map_info(db, user, row, pin):
    assert_media_access(db,user,"map",row.id)
    data=dict(kind="map", id=row.id, title=row.filename, description=(row.description or "")[:800])
    if pin:
        try:
            path=safe_join(row.relative_path, must_exist=True)
            assert_not_linked(path)
            if path.resolve()!=Path(row.filepath).resolve():
                raise HTTPException(409,"Map moved")
            with path.open("rb") as file:
                import hashlib
                data["digest"]=hashlib.file_digest(file,"sha256").hexdigest()
        except (LibraryFSError,OSError) as exc:
            raise HTTPException(409,"Map unavailable") from exc
    return data

def choices(db,user):
    result=[card_info(r) for r in db.query(Character).filter_by(user_id=user.id,status="active").order_by(Character.name,Character.id)]
    for row in db.query(GenericMap).filter_by(is_missing=False).order_by(GenericMap.filename,GenericMap.id):
        try:
            result.append(map_info(db,user,row,False))
        except HTTPException:
            continue
    from ...models import Book
    from ..books.access import can_read_book
    from ..library_fs.protection import reserve
    import sqlite3
    result.extend(dict(kind="book",id=b.id,title=b.title) for b in db.query(Book).filter_by(is_missing=False).order_by(Book.title,Book.id)
                  if can_read_book(db,b,user))
    try:
        store=reserve(db,allow_unused=True)
        if store:
            for key,title in store.execute("SELECT id,json_extract(body,'$.title') FROM library WHERE owner=? AND kind='modules' ORDER BY rowid DESC",(user.id,)):
                if isinstance(title,str) and title.strip():
                    result.append(dict(kind="module",id=key,title=title))
    except (sqlite3.Error,LibraryFSError) as exc:
        raise HTTPException(409,"Check the paired library") from exc
    return result

def select(db,user,kind,key):
    if kind=="card":
        row=db.query(Character).filter_by(user_id=user.id,status="active",id=key).first()
        if row:
            return card_info(row)
    elif kind=="map":
        row=db.query(GenericMap).filter_by(id=key,is_missing=False).first()
        if row:
            return map_info(db,user,row,True)
    elif kind in ("book","module"):
        from ...routers.campaigns.origins import resolve
        doc=resolve(db,user,kind,key,1)
        return dict(kind=kind,id=key,title=doc.title,digest=doc.digest)
    raise HTTPException(409,"Reference unavailable")

def pin(data):
    import json
    return [data["kind"], data["id"],sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()]

def validate(db,user,refs):
    data=[select(db,user,r[0],r[1]) for r in refs]
    if [pin(d) for d in data]!=refs:
        raise HTTPException(409,"Reference changed")
    return data
