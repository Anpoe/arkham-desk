"""Private, opt-in regression. No copied book, model requests or library writes."""
from collections import Counter
from contextlib import closing
from copy import deepcopy
import json
import os
from pathlib import Path
import sqlite3

import pytest

from backend.services import prep_book, prep_core, prep_quality, prep_stages, random_tables
from backend.services.desk_protocol import Entry

pytestmark = pytest.mark.skipif(not os.getenv("ARKHAM_REFERENCE_DATA"), reason="local reference only")


def read(root, filename, sql, params):
    with closing(sqlite3.connect((root / filename).resolve().as_uri()+"?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        (record,) = db.execute(sql, params).fetchall()
        return record[0]


def test_reference(tmp_path):
    from backend.visual_pdf import render

    root = Path(os.environ["ARKHAM_REFERENCE_DATA"])
    m = json.loads(read(root, "table.sqlite3",
        "SELECT body FROM library WHERE kind='modules' AND trim(json_extract(body,'$.title'))=?",
        ("给我你的思维瓶",)))
    doc, = m["documents"]
    text = doc["text"]
    task = dict(system=m["system"], spec=dict(max_requests=1000),
                segments=[dict(part, document=doc["id"], local=part["start"], number=1)
                          for part in prep_book.segments(doc)])
    prep_stages.initialize(task)
    assert task["size"] == 50
    notes = []
    for i in range(16):
        task["progress"] = i
        packet = prep_stages.packet(None,task,text,prior=notes)
        assert packet["context"]["page"] == i+1
        quote = packet["source"].strip().splitlines()[-1].strip()[:50]
        reading = prep_stages.Reading(summary=quote,quote=quote,entities=[],questions=[])
        prep_stages.verify(None,task,reading,packet["source"],None,prior=notes)
        notes.append(reading.model_dump())
        if i == 2:
            assert packet["context"]["coverage"]["随机表"] == ["D6"]
            table, = [r for r in m["entries"] if r["kind"]=="随机表"]
            card = Entry(id="t",kind="随机表",name=table["name"],text=table["text"])
            prep_quality.table_check(card,packet["source"])
            assert len(random_tables.parse(card.text)[1]) == 6
            assert prep_quality.missing(packet["source"],[])
            assert not prep_quality.missing(packet["source"],[card])
    task["progress"]=16
    plan=prep_stages.packet(None,task,text,prior=notes)
    candidates=plan["context"]["trigger_candidates"]
    assert len(candidates["4"])>=2 and "第二次" in "".join(candidates["5"])
    # Replay the edited graph as explicit input. This verifies storage semantics only.
    before=m["prepOriginal"]
    gold=m["entries"]
    assert (len(before),len(gold))==(66,69)
    assert sum(bool(r.get("branches")) for r in before)==2
    assert prep_quality.warnings(before) and not prep_quality.warnings(gold)
    rows={r["id"]:deepcopy(r) for r in gold}
    edits=[]
    for row in rows.values():
        edit={"id":row["id"]}
        for field in ("links","branches","global","order"):
            if field in row:
                edit[field]=row.pop(field)
        edits.append(edit)
    prep_core.organize(rows,edits)
    def edges(items,field):
        return Counter((r["id"],e["to"],e["label"]) for r in items for e in r.get(field,[]))
    for field,total in (("links",172),("branches",26)):
        assert edges(rows.values(),field)==edges(gold,field)
        assert sum(edges(gold,field).values())==total
    assert sum(bool(r.get("global")) for r in rows.values())==3
    assert sum(bool(r.get("branches")) for r in rows.values())==7
    assert all(r.get("identity") and r.get("goal") and r.get("appearance")
               for r in rows.values() if r["kind"]=="人物")
    assert len(m["templates"])==2
    pdf=Path(read(root,"ARKHAM.db","SELECT filepath FROM books WHERE id=?",(doc["id"],)))
    render(str(pdf),tmp_path,list(range(1,17)))
    pages=[json.loads((tmp_path/f"{i}.json").read_text(encoding="utf8")) for i in range(1,17)]
    assert all(pages[a["page"]-1]["regions"] for a in m["assets"])
    assert [a["page"] for a in m["assets"] if a["kind"]=="map"]==[11]
    assert pages[10]["text"].strip()=="11"
    assert any(w*h>0.9 for _,_,w,h,*_ in pages[10]["regions"])

    replay_reference(task,text,notes,m)


def replay_reference(task,text,notes,module):
    """Exercise the remaining 34 transitions with selected stored inputs, not AI generation."""

    saved=notes.copy()
    gold=module["entries"]
    raw=module["prepOriginal"]
    paths=[r for r in gold if r["kind"] in ("场景","结局") or r.get("global")]
    edits=[{k:r[k] for k in ("id","order","branches","global") if k in r} for r in paths]
    for i in range(len(saved),task["size"]):
        task["progress"]=i
        packet=prep_stages.packet(None,task,text,prior=saved)
        stage=packet["stage"]
        source=packet["source"]
        if stage=="plan":
            value=dict(overview=module["title"],timeline=[r["when"] for r in paths if r.get("global")],
                choices=[r["name"] for r in paths if r["kind"]=="场景"],motives=[],clues=[],risks=[],
                tools={k:"回放" for k in ("地图","资料","展示","日程","遭遇","随机表")})
        elif stage=="archive":
            page=packet["context"]["page"]
            cards=[]
            for r in paths:
                if (r.get("page") or (5 if r.get("global") else 13)) != page:
                    continue
                quote=next((s for s in (r["name"],"第二次使用","至少一条思想链","24 小时","维斯卡","海力蒙","德林穆恩") if s in source),None)
                assert quote
                cards.append(dict(id=r["id"],name=r["name"],text=r["text"],kind=r["kind"],
                                  quote=quote,**{k:r[k] for k in ("when","order") if k in r}))
            for r in raw:
                if page>=14 and r.get("numbers") and r["name"] in source:
                    cards.append(dict(id=r["id"],kind=r["kind"],name=r["name"],quote=r["name"],
                                      text=r["text"],numbers=r["numbers"]))
                if page==3 and r["kind"]=="随机表":
                    cards.append(dict(id=r["id"],kind=r["kind"],name=r["name"],quote="D6",text=r["text"]))
            value=dict(cards=cards,chapter=dict(rules="D&D 5e",notes=[]),
                       exclusion="" if cards else "仅回放指定字段")
        elif stage=="review":
            value=dict(checked=[r["id"] for r in packet["context"]["original"]["cards"]],finding="回放")
        else:
            value=dict(opening=paths[0]["name"],alternate="并行顺序",failure="交付不足",
                       untested=["非回放字段"],blockers=[],graph=edits)
        answer=prep_stages.STAGES[stage][0].model_validate(value)
        prep_stages.verify(None,task,answer,source,None,prior=saved,full_text=text)
        saved.append(answer.model_dump(by_alias=True,exclude_unset=True))
    _,cards,issues=prep_stages.merge(task,saved)
    assert not issues
    assert sum(len(c.get("branches",[])) for c in cards)==26
    assert sum(bool(c.get("global")) for c in cards)==3
    assert sum(bool(c.get("numbers")) for c in cards)==7
    assert sum(c["kind"]=="随机表" for c in cards)==1
