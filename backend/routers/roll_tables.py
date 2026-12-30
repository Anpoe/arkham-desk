"""Personal reusable tables and private live draw receipts."""
from contextlib import closing
from datetime import datetime, timezone
from uuid import UUID
import json
import hashlib

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import CurrentUser, require_not_guest
from backend.services.random_tables import draw

router = APIRouter(prefix="/roll-tables")


class Sheet(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    text: str = Field(max_length=64000)


class Edit(Sheet):
    category: str = Field(default="其他", max_length=40)
    id: UUID
    version: int = Field(ge=0)
    remove: bool = False


class Roll(Sheet):
    campaign: str = Field(default="", max_length=128)
    source: str = Field(default="", max_length=500)
    request: UUID


def store():
    from .table_data import connect
    db = connect()
    db.execute("""CREATE TABLE IF NOT EXISTS roll_sheets(
        owner TEXT,id TEXT,name TEXT,body TEXT,version INTEGER,PRIMARY KEY(owner,id))""")
    db.execute("""CREATE TABLE IF NOT EXISTS roll_categories(
        owner TEXT,id TEXT,category TEXT,PRIMARY KEY(owner,id))""")
    db.execute("""CREATE TABLE IF NOT EXISTS roll_history(
        owner TEXT,campaign TEXT,request TEXT,fingerprint TEXT,body TEXT,
        PRIMARY KEY(owner,campaign,request))""")
    return db


@router.get("")
def library(campaign: str = "", user: CurrentUser = Depends(require_not_guest)):
    with closing(store()) as db:
        tables = [dict(id=i, name=n, text=b, version=v, category=c) for i,n,b,v,c in db.execute(
            """SELECT id,name,body,version,COALESCE(category,'其他') FROM roll_sheets
            LEFT JOIN roll_categories USING(owner,id) WHERE owner=? ORDER BY name""", (user.id,))]
        records = db.execute("""SELECT body FROM roll_history WHERE owner=? AND campaign=?
            ORDER BY rowid DESC LIMIT 30""", (user.id,campaign))
        return dict(tables=tables, history=[json.loads(r[0]) for r in records])


@router.post("/save")
def save(item: Edit, user: CurrentUser = Depends(require_not_guest)):
    if not item.name.strip():
        raise HTTPException(422, "请填写表名")
    key = user.id, str(item.id)
    with closing(store()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT version FROM roll_sheets WHERE owner=? AND id=?", key).fetchone()
        if (row[0] if row else 0) != item.version:
            raise HTTPException(409, "表格已变更，请保留草稿并重新载入")
        db.execute("DELETE FROM roll_categories WHERE owner=? AND id=?", key)
        if item.remove:
            db.execute("DELETE FROM roll_sheets WHERE owner=? AND id=?", key)
        else:
            db.execute("INSERT INTO roll_categories VALUES(?,?,?)", (*key,item.category.strip() or "其他"))
            db.execute("INSERT OR REPLACE INTO roll_sheets VALUES(?,?,?,?,?)",
                       (*key,item.name.strip(),item.text,item.version+1))
        return {"version": item.version+1}


@router.post("/draw")
def execute(item: Roll, user: CurrentUser = Depends(require_not_guest)):
    try:
        if not item.campaign:
            return draw(item.text)
        key = user.id, item.campaign, str(item.request)
        fingerprint = hashlib.sha256(item.model_dump_json().encode()).hexdigest()
        with closing(store()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("""SELECT fingerprint,body FROM roll_history
                WHERE owner=? AND campaign=? AND request=?""", key).fetchone()
            if previous:
                if previous[0] != fingerprint:
                    raise HTTPException(409, "请求与原抽取不一致，请查看历史")
                return json.loads(previous[1])
            result = dict(name=item.name, source=item.source, request=str(item.request),
                          time=datetime.now(timezone.utc).isoformat(), **draw(item.text))
            db.execute("INSERT INTO roll_history VALUES(?,?,?,?,?)",
                       (*key,fingerprint,json.dumps(result,ensure_ascii=False)))
            return result
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
