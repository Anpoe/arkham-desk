from contextlib import asynccontextmanager
import json
from backend.tests.test_table_host import game as game, structured, host, save
from uuid import uuid4
from collections import Counter

import pytest
from backend.auth import CurrentUser, get_current_user
from backend.services import random_tables as rt
from backend.tests.test_table_data import client as client

URL = "/table/roll-tables"
TABLE = "| D100 | 结果 | 说明 |\n|---|---|---|\n|01–75|安静||\n|76–100|遭遇 1D4 名强盗|秘密|"


def test_roll(monkeypatch):
    values = iter([82, 2, 99, 0, 0])
    monkeypatch.setattr(rt.secrets, "randbelow", lambda n: next(values))
    result = rt.draw(TABLE)
    assert result["result"] == "遭遇 3 名强盗"
    assert result["note"] == "秘密"
    assert [r["total"] for r in result["rolls"]] == [83,3]
    assert rt.draw(TABLE)["span"] == "76–100"
    assert rt.draw(TABLE)["span"] == "01–75"


def test_distribution(monkeypatch):
    values = iter(n for i in range(6) for j in range(6) for n in (i,j))
    monkeypatch.setattr(rt.secrets, "randbelow", lambda n: next(values))
    dist = Counter(rt.draw("|2D6|结果|\n|2-12|成功|")["rolls"][0]["total"] for _ in range(36))
    assert dist[7] == 6 and dist[2] == dist[12] == 1


@pytest.mark.parametrize("bad",["77-100","75-100","76-101","空"])
def test_invalid(bad):
    with pytest.raises(ValueError):
        rt.draw(TABLE.replace("76–100",bad))


def test_private_draw():
    entries = [dict(kind="随机表",index=1,name="夜间",text=TABLE)]
    private = {}
    assert "error" in rt.host_draw(entries,private,2,1)
    record = rt.host_draw(entries,private,1,1)
    assert private["tableDraws"] == [record]


def test_library_and_receipts(client):
    item=dict(name="夜间",category="遭遇",text=TABLE,id=str(uuid4()),version=0)
    assert client.post(URL+"/save",json=item).status_code == 200
    assert client.post(URL+"/save",json=item).status_code == 409
    body=dict(name="夜间",text=TABLE,request=str(uuid4()))
    assert client.post(URL+"/draw",json=body).status_code == 200
    assert not client.get(URL).json()["history"]
    body["campaign"]="abc"
    result=client.post(URL+"/draw",json=body).json()
    assert "rolls" in result
    assert client.post(URL+"/draw",json=body).json()==result
    assert client.post(URL+"/draw",json={**body,"name":"改"}).status_code==409
    assert client.get(URL+"?campaign=abc").json()["history"]==[result]
    assert not client.get(URL+"?campaign=xyz").json()["history"]
    assert client.get(URL).json()["tables"][0]["text"]==TABLE
    assert client.get(URL).json()["tables"][0]["category"]=="遭遇"
    assert client.post(URL+"/save",json={**item,"version":1,"remove":True}).is_success
    assert client.get(URL+"?campaign=abc").json()==dict(tables=[],history=[result])
    client.app.dependency_overrides[get_current_user]=lambda:CurrentUser("two","two","gm")
    assert client.get(URL+"?campaign=abc").json()==dict(tables=[],history=[])
    client.app.dependency_overrides[get_current_user]=lambda:CurrentUser("x","x","guest")
    assert client.get(URL).status_code==403


def test_host_receipts(game,monkeypatch):
    client,post,event,data=game
    module=dict(title="雾港",system="coc",entries=[
        dict(name="夜间",kind="随机表",text=TABLE)])
    assert save(client,2,"modules","m",module).is_success
    data["revision"]=3
    seen=[]

    @asynccontextmanager
    async def fake(tools,dispatch,instructions):
        class Model:
            @structured
            async def turn(self,payload):
                info=json.loads(payload)
                if info["kind"]=="query":
                    assert "recentTableDraws" not in info
                    assert "error" in await dispatch("draw_table",dict(index=1))
                elif seen:
                    assert info["recentTableDraws"]==seen
                else:
                    seen.append(await dispatch("draw_table",dict(index=1)))
                    assert "rolls" in seen[0]
                return "树影摇晃"
        yield Model()

    monkeypatch.setattr(host,"open_host",fake)
    assert post("start").is_success
    event("守夜")
    first=post("turn")
    assert first.is_success,first.text
    assert "tableDraws" not in first.text and "秘密" not in first.text
    assert post("turn").json()==first.json() and len(seen)==1
    event.accept(first.json())
    event("回顾","query")
    event.accept(post("turn").json())
    event("继续")
    assert post("turn").is_success
