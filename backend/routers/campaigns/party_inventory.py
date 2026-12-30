"""Project a campaign's movements onto the owner's existing character sheets.

The play receipt, stock and all touched sheets are saved in the caller's transaction.
Only lots issued by this campaign can be moved or reversed by its host.
"""
from collections import defaultdict

from fastapi import HTTPException
from pydantic import BaseModel, Field

from ...models.characters import Character
from ...models.content import ContentEntry
from ...models.hosting import HostReceipt
from .field_log import GuestProfile, decode


class PartyRegistration(GuestProfile):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    memo: str = Field(default="", max_length=200)


def _registered(db, actor, cid):
    # Campaign-level registrations predate play. In-session profile edits take precedence.
    rows = db.query(HostReceipt).filter_by(
        actor=actor, campaign_id=cid, action="add_member"
    ).order_by(HostReceipt.created.desc(), HostReceipt.request_id.desc())
    for row in rows:
        yield Member(id="guest:" + row.request_id, schema_ref="guest", items=[],
                     **row.result["profile"])



class Holding(BaseModel):
    lot: str
    name: str
    key: str
    quantity: int
    via: str
    scene: str


class Member(BaseModel):
    id: str
    name: str
    schema_ref: str
    items: list[Holding]
    hp: int | None = None
    ac: int | None = None
    memo: str = ""


def _members(db, actor, cid):
    return db.query(Character).filter(
        Character.user_id == actor, Character.in_campaigns([cid]), Character.status == "active"
    ).order_by(Character.name, Character.id)


def _history(rows):
    cancelled = set()
    for record in rows:
        if record.kind != "change":
            continue
        action = decode(record.body)
        if action.undo:
            cancelled.add(action.undo)
        elif record.id not in cancelled and (action.move or action.guest):
            yield action


def _rows(card):
    for field in ("equipment", "magic_items"):
        rows = (card.data or {}).get(field)
        if isinstance(rows, list):
            for i, item in enumerate(rows):
                per = item.get("_per") if isinstance(item, dict) else None
                if isinstance(per, dict) and per.get("_host_lot"):
                    yield field, i, item, per


def party_inventory(db, actor, cid, notes):
    recent = {}
    guests = {}
    counts = defaultdict(int)
    for change in _history(reversed(notes)):
        if change.guest:
            guests.setdefault(change.key, Member(id=change.key, name=change.name, items=[],
                schema_ref="guest", hp=change.guest.hp, ac=change.guest.ac, memo=change.detail))
            continue
        m = change.move
        counts[(m.recipient, m.lot)] += m.quantity
        counts[(m.sender, m.lot)] -= m.quantity
        if m.recipient:
            recent.setdefault((m.recipient, m.lot), change)
    for member in _registered(db, actor, cid):
        guests.setdefault(member.id, member)
    for (owner, lot), c in recent.items():
        if owner in guests and counts[owner, lot] > 0:
            guests[owner].items.append(Holding(lot=lot, name=c.name, key=("owned:" + lot) if c.sale else c.key,
                quantity=counts[owner, lot], via=c.result, scene=c.scene_name))
    members = list(reversed(list(guests.values())))
    for card in _members(db, actor, cid):
        items = []
        for _, _, _, per in _rows(card):
            lot = per["_host_lot"]
            c = recent.get((card.id, lot)) if isinstance(lot, str) else None
            quantity = per.get("qty", 1)
            if c and isinstance(quantity, (int, float)) and 0 < quantity <= 999999:
                items.append(Holding(lot=lot, name=c.name,
                    key=("owned:" + lot) if c.sale else c.key, quantity=int(quantity),
                    via=c.result, scene=c.scene_name))
        members.append(Member(id=card.id, name=card.name, schema_ref=card.schema_ref, items=items))
    return members


def _conflict():
    raise HTTPException(409, "Check the current party and inventory")


def apply_move(db, actor, cid, action, records):
    from ..characters.core import _schema_for, _validated_document, _coerce_all, automatic_grants

    reverse = bool(action.undo)
    if reverse:
        action = decode(next(r.body for r in records if r.id == action.undo))
    move = action.move
    if not move and not action.participant:
        return
    ids = {action.participant}
    if move:
        ids.update((move.sender, move.recipient, move.payer))
    ids.discard(None)
    cards = {c.id: c for c in _members(db, actor, cid).filter(Character.id.in_(ids)).with_for_update()}
    log = list(_history(records))
    guests = {}
    for row in log:
        if row.guest:
            guests.setdefault(row.key, row)
    if ids - cards.keys() - guests.keys():
        for member in _registered(db, actor, cid):
            guests.setdefault(member.id, member)
    if set(cards) | (ids & guests.keys()) != ids:
        _conflict()
    if not move:
        return
    if not reverse and action.sale and (cards | guests)[move.payer or move.recipient].name != action.sale.buyer:
        _conflict()
    history = [entry for entry in log if entry.move]
    chain = [a for a in history if a.move.lot == move.lot]
    if not reverse and not move.sender:
        if chain:
            _conflict()
        if not action.sale and any(a.key == action.key and not a.move.sender for a in history):
            _conflict()
    elif not chain or chain[-1].name != action.name:
        _conflict()
    first = chain[-1] if chain else action
    if not reverse and move.sender:
        expected = "owned:" + move.lot if first.sale else first.key
        if action.key != expected:
            _conflict()
    if reverse and (not chain or chain[0] != action):
        _conflict()
    balances = defaultdict(int)
    for a in chain:
        balances[a.move.recipient] += a.move.quantity
        balances[a.move.sender] -= a.move.quantity
    src, dst = (move.recipient, move.sender) if reverse else (move.sender, move.recipient)
    for who, delta in ((src, -move.quantity), (dst, move.quantity)):
        if not who:
            continue
        if who in guests:
            if not 0 <= balances[who] + delta <= 999999:
                _conflict()
            continue
        card = cards[who]
        schema = _schema_for(db, actor, card.schema_ref)
        if not schema:
            _conflict()
        document = _validated_document(schema)
        found = [row for row in _rows(card) if row[3]["_host_lot"] == move.lot]
        if len(found) > 1 or bool(found) != bool(balances[who]):
            _conflict()
        before = balances[who]
        qty = before + delta
        if qty < 0 or qty > 999999:
            _conflict()
        if found:
            field, index, item, per = found[0]
            if per.get("qty") != before or (item.get("_inline") and item.get("name") != first.name):
                _conflict()
            if item.get("_ref") and (not first.sale or first.sale.product != "catalog:" + item["_ref"]):
                _conflict()
            if not qty and (per.get("equipped") or per.get("attuned")):
                _conflict()
        else:
            field = "equipment"
            item = {"_inline": True, "name": first.name}
            product = first.sale and first.sale.product
            if product and product.startswith("catalog:"):
                ref = product.removeprefix("catalog:")
                hit = db.query(ContentEntry).filter(ContentEntry.schema_id == card.schema_ref,
                    ContentEntry.entry_id == ref, ContentEntry.content_type.in_(["item", "magic_item"])).first()
                if hit and hit.name == first.name:
                    field = "magic_items" if hit.content_type == "magic_item" else "equipment"
                    item = {"_ref": ref, "_source": hit.source}
            per = {"_host_lot": move.lot}
        if document.get("fields", {}).get(field, {}).get("type") != "content_list":
            _conflict()
        data = dict(card.data or {})
        rows = list(data.get(field) or [])
        if found:
            rows.pop(index)
        if qty:
            changed = {**item, "_per": {**per, "qty": qty}}
            checked = _coerce_all(document, {field: [changed]}).get(field) or []
            if not checked or checked[0].get("_per", {}).get("_host_lot") != move.lot:
                _conflict()
            rows.insert(index if found else len(rows), checked[0])
        from ...services.characters.schema import MAX_ROWS
        if len(rows) > MAX_ROWS:
            _conflict()
        data[field] = rows
        card.data = automatic_grants(db, document, data, actor)
