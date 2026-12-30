import json
import pytest
from backend.tests.test_preparation import prep as prep, uid

pytestmark = pytest.mark.sqlite_only


def test_field_actions_and_undo(prep):
    p = prep
    a, b = p.new(), p.new()
    start, other = p.play(a, "start"), p.play(b, "start")
    def action(s, category="person", **data):
        return dict(session_id=s, body=json.dumps(dict(
            version=1, category=category, key="subject", name="S", scene_key="one",
            scene_name="Harbor", result="Gone", detail="Details", **data)))
    def send(c, values):
        body = p.cmd(c, "change", **values)
        r = p.client.post(c, headers=p.h,json=body)
        if r.is_success:
            assert p.client.post(c, headers=p.h,json=body).json() == r.json()
        return r
    def records(c):
        return p.client.get(c,headers=p.h).json()["records"]
    first=send(a,action(start))
    assert first.is_success and len(records(a))==1
    assert not records(b) and records(a)[0]["change"]["category"]=="person"
    rid=first.json()["record_id"]
    assert send(b,action(other,"undo",undo=rid)).status_code==409
    assert send(a,action(other)).status_code==409
    sale=dict(seller="A", buyer="B", stock=2, sold=3, price=5, currency="gp")
    assert send(a,action(start,"sale",sale=sale)).status_code==422
    sale["sold"]=1
    r=send(a,action(start,"sale",sale=sale))
    assert r.is_success and records(a)[1]["change"]["sale"] == sale
    assert send(a,action(start,"undo",undo=rid)).status_code==409
    correction=action(start,"undo",undo=r.json()["record_id"])
    assert send(a,correction).is_success
    assert send(a,correction).status_code==409
    p.play(a,"end",session_id=start)
    assert send(a,action(start)).status_code==409
    sid=p.play(a,"start")
    assert send(a,action(sid,"undo",undo=rid)).is_success
    assert len(records(a))==4 and not records(b)


def test_merchant_stock_does_not_cross_vendors(prep):
    p = prep
    c = p.new()
    sid = p.play(c, "start")

    actor = "guest:" + uid()
    p.play(c,"change",session_id=sid,body=json.dumps(dict(version=1,category="person",key=actor,
        name="Buyer",scene_key="a",scene_name="Hall",result="Here",detail="",guest={})))
    def store(vendor, count, sold, override=None):
        sale = dict(seller="Alex", vendor=vendor, product="rope", buyer="Buyer", stock=count,
                    sold=sold, price=200, currency="gp")
        key = json.dumps([override or vendor, "rope"], ensure_ascii=False, separators=(",", ":"))
        change = dict(version=1, category="sale", key=key, name="Rope", scene_key="a",
                      scene_name="Hall", result="Stock", detail="", sale=sale)
        if sold:
            change["move"]=dict(lot=uid(),operation="buy",quantity=sold,recipient=actor)
        return p.client.post(c, headers=p.h, json=p.cmd(c, "change", session_id=sid,
                             body=json.dumps(change)))

    assert store("a", 3, 0).is_success
    assert store("b", 1, 1).is_success
    assert store("b", 1, 1, "a").status_code == 422
    assert store("a", 3, 2).is_success
    assert store("a", 3, 2).status_code == 409
    assert store("a", 1, 1).is_success
    assert store("b", 1, 1).status_code == 409
    assert store("b", 2, 0).is_success
    assert store("b", 2, 2).is_success


def test_sheetless_party_item_pipeline(prep):
    p = prep
    c, other = p.new(), p.new()
    sid = p.play(c, "start")
    a, b = "guest:" + uid(), "guest:" + uid()
    def submit(kind="item", key="loot", name="Pin", status=200, **kw):
        record = dict(version=1, category=kind, key=key, name=name, scene_key="s1",
                      scene_name="Scene", result="Result", detail="", **kw)
        body = p.cmd(c, "change", session_id=sid, body=json.dumps(record))
        r = p.client.post(c, headers=p.h, json=body)
        assert r.status_code == status, r.text
        if r.is_success:
            assert p.client.post(c, headers=p.h, json=body).json() == r.json()
            return r.json()["record_id"]
    def possessions():
        result = p.client.get(c,headers=p.h).json()["party"]
        return {m["id"]:sum(item["quantity"] for item in m["items"]) for m in result}
    submit("person", a, "Scout", guest={})
    submit("person", b, "Scout", guest={"ac": 14})
    assert possessions() == {a:0,b:0}
    lot = uid()
    submit(move=dict(lot=lot, operation="gift", recipient=a, quantity=2))
    submit(status=409,move=dict(lot=uid(), operation="take", recipient=a, quantity=1))
    submit(status=409,move=dict(lot=lot, operation="transfer", sender=a,recipient="guest:"+uid(),quantity=1))
    submit(status=409,move=dict(lot=lot, operation="transfer", sender=a,recipient=b,quantity=3))
    assert possessions() == {a:2,b:0}
    submit(move=dict(lot=lot,operation="transfer",sender=a,recipient=b,quantity=1))
    assert possessions() == {a:1,b:1}
    used=submit(move=dict(lot=lot,operation="consume",sender=b,quantity=1))
    assert possessions() == {a:1,b:0}
    submit("undo",undo=used)
    assert possessions() == {a:1,b:1}
    sale=dict(vendor="v1",product="book",seller="Shop",buyer="Scout",sold=1,stock=1,price=100,currency="gp")
    key=json.dumps(["v1","book"],separators=(",", ":"))
    submit("sale",key,"Book",sale=sale,status=422)
    bought=submit("sale",key,"Book",sale=sale,move=dict(lot=uid(),operation="buy",
        recipient=b,payer=a,quantity=1))
    assert possessions() == {a:1,b:2}
    submit("undo",undo=bought)
    assert possessions() == {a:1,b:1}
    assert not p.client.get(other,headers=p.h).json()["party"]


def test_sheetless_to_local_sheet_and_back(prep):
    p = prep
    campaign = p.new()
    sid = p.play(campaign, "start")
    guest = "guest:" + uid()
    schema = {
        "id": "table-bags-demo", "name": "Inventory",
        "fields": {"equipment": {"type": "content_list", "content_type": "item",
                                "per_entry_fields": {"qty": {"type": "number", "default": 1}}}},
        "content_types": {"item": {"identity_field": "name", "fields": {"name": {"type": "text"}}}},
    }
    install = p.client.post("/api/characters/schemas", headers=p.h, json={"document": schema})
    assert install.is_success, install.text
    create = p.client.post("/api/characters", headers=p.h, json={
        "campaign_id": campaign.split("/")[3], "schema_ref":schema["id"], "name": "Local", "data": {}})
    assert create.is_success, create.text
    local = create.json()["id"]
    def submit(kind, key, name, **kw):
        row=dict(version=1, category=kind, key=key, name=name, scene_key="s", scene_name="Pier",
                 result="A", detail="", **kw)
        return p.play(campaign, "change", session_id=sid, body=json.dumps(row))
    def equipment():
        return p.client.get("/api/characters/"+local, headers=p.h).json()["data"]["equipment"]
    try:
        submit("person",guest,"Hero",guest={})
        lot = uid()
        submit("item","loot","Coin",move=dict(operation="gift", recipient=guest, quantity=2, lot=lot))
        submit("item","loot","Coin",move=dict(operation="transfer", sender=guest, recipient=local, quantity=1, lot=lot))
        assert equipment()[0]["_per"]["qty"] == 1
        assert equipment()[0]["_per"]["_host_lot"] == lot
        submit("item","loot","Coin",move=dict(operation="transfer",sender=local,recipient=guest,quantity=1,lot=lot))
        assert not equipment()
        party = p.client.get(campaign,headers=p.h).json()["party"]
        assert next(m for m in party if m["id"]==guest)["items"][0]["quantity"]==2
    finally:
        p.client.delete("/api/characters/"+local,headers=p.h)
        p.client.delete("/api/characters/schemas/"+schema["id"],headers=p.h)


def test_register_without_session(prep):
    p = prep
    c, other = p.new(), p.new()
    def post(body):
        return p.client.post(c, headers=p.h, json=body)
    def view(url):
        return p.client.get(url, headers=p.h).json()
    for invalid in ({"name": "  "}, {"name": "Bob", "hp": -1}, {"name": "Bob", "items": []}):
        assert post(p.cmd(c, "add_member", body=json.dumps(invalid))).status_code == 422
    cmd = p.cmd(c, "add_member", body=json.dumps({"name": "Bob"}))
    receipt = post(cmd)
    assert receipt.is_success, receipt.text
    assert post(cmd).json() == receipt.json()
    state = view(c)
    assert not state["sessions"] and not state["records"] and not view(other)["party"]
    member, = state["party"]
    assert member["hp"] is None and member["ac"] is None and member["name"] == "Bob"
    sid = p.play(c, "start")
    p.play(c, "change", session_id=sid, body=json.dumps(dict(
        version=1, category="item", key="loot", name="Map", scene_key="s",
        scene_name="Hall", result="Found", detail="",
        move=dict(lot=uid(), operation="take", quantity=1, recipient=member["id"]))))
    p.play(c, "end", session_id=sid)
    p.play(c, "add_member", body=json.dumps({"name": "Ada", "ac": 12, "memo": "Scout"}))
    state = view(c)
    assert len(state["sessions"]) == 1
    bob, ada = state["party"]
    assert bob["items"][0]["name"] == "Map" and ada["ac"] == 12 and ada["memo"] == "Scout"
