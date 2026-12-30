"""One command, one campaign revision, one private receipt."""

from itertools import chain
from uuid import uuid4
from fastapi import HTTPException
from sqlalchemy.orm import Session

from ...models.base import utc_iso
from ...models.hosting import (
    HostState,
    HostSession,
    HostReceipt,
    HostObject,
    HostAppearance,
    HostPreparationNote,
    HostDetail,
    HostMeeting,
)
from .hosting import account, target, lock_writes, generation, check_request
from .preparation_sources import catalog, name_key
from .preparation_types import PrepAction, PrepReceipt, PrepVerification


def require(ok):
    if not ok:
        raise HTTPException(409, "Recheck campaign, source and revision")


def read(db, user, cid):
    if (
        db.get_bind().dialect.name == "sqlite"
        and not db.connection().connection.driver_connection.in_transaction
    ):
        db.connection().exec_driver_sql("BEGIN")
    actor = account(db, user, True)
    campaign = target(db, actor.id, cid)
    state = db.get(HostState, cid)
    objects, candidates = catalog(db, actor.id, cid)

    def rows(model):
        return db.query(model).filter_by(campaign_id=cid)

    return dict(
        campaign_id=cid,
        actor=actor.id,
        generation=generation(db),
        writable=not campaign.is_archived and not campaign.is_gm_campaign,
        revision=state.revision if state else 0,
        focus=state.focus if state else None,
        place=state.place if state else None,
        sessions=[
            dict(
                id=s.id,
                number=s.number,
                started=utc_iso(s.started),
                ended=utc_iso(s.ended),
                place=s.place,
                summary=s.summary,
                plan=s.plan,
            )
            for s in rows(HostSession).order_by(HostSession.number)
        ],
        objects=list(objects.values()),
        candidates=candidates,
        notes=[
            dict(id=n.id, target=n.target, body=n.body)
            for n in rows(HostPreparationNote).order_by(HostPreparationNote.id)
        ],
        meetings=[
            dict(
                id=m.id,
                recorded=utc_iso(m.recorded),
                person=m.person,
                session_id=m.session_id,
                place=m.place,
                label=m.label,
                attitude=m.attitude,
            )
            for m in rows(HostMeeting).order_by(HostMeeting.recorded, HostMeeting.id)
        ],
        appearances=[
            dict(scene=a.scene, person=a.person, purpose=a.purpose, revision=a.revision)
            for a in rows(HostAppearance).order_by(HostAppearance.scene, HostAppearance.person)
        ],
        receipts=[
            r.result
            for r in rows(HostReceipt)
            .filter_by(actor=actor.id, action="prepare")
            .order_by(HostReceipt.created)
        ],
    )


def authorize(db, user, cid, body):
    actor = account(db, user, True)
    target(db, actor.id, cid, True)
    return check_request(db, user, body.model_dump(mode="json"), "prepare", cid)


def verify(db: Session, user, cid: str, body: PrepAction) -> PrepVerification:
    old, _ = authorize(db, user, cid, body)
    state = db.get(HostState, cid)
    return PrepVerification(
        receipt=old.result if old else None,
        retryable=old is None and body.revision == (state.revision if state else 0),
    )


def open_session(db, cid, sid):
    session = db.query(HostSession).filter_by(campaign_id=cid, id=sid, open_slot=1).first()
    require(session)
    return session


def resolve(candidates, source, kind, confirmed):
    match = next((c for c in candidates if c.source == source and c.kind == kind), None)
    require(match and (kind != "person" or not match.ambiguous or confirmed))
    return match


def create_object(db, cid, kind, parent, label, origin):
    key = str(uuid4())
    obj = HostObject(
        id=key, campaign_id=cid, kind=kind, parent=parent, label=origin.label if origin else label
    )
    db.add(obj)
    db.flush()
    if origin:
        db.add(HostDetail(campaign_id=cid, id=key, **origin.source.model_dump()))
    return key


def cast(db, state, body, result):
    cid = state.campaign_id
    objects, candidates = catalog(db, state.owner, cid)
    people = {k: x for k, x in objects.items() if x.kind == "person"}
    if body.action == "person":
        require(bool(body.label.strip()) != bool(body.source))
        origin = None
        if body.source:
            origin = resolve(candidates, body.source, "person", body.confirmed)
            if origin.object_id:
                result.ids = [origin.object_id]
                return
        elif not body.confirmed:
            requested = name_key("person", body.label)
            require(
                all(
                    name_key(x.kind, x.label) != requested
                    for x in chain(people.values(), candidates)
                )
            )
        result.ids = [create_object(db, cid, "person", None, body.label.strip(), origin)]
        result.created = 1
        return
    scene = objects.get(body.target)
    require(scene and scene.kind == "scene" and scene.status != "unavailable" and body.selections)
    # Resolve the entire batch before staging identities or changing the scene.
    plan = []
    seen = set()
    for choice in body.selections:
        require(bool(choice.person) != bool(choice.source))
        candidate = None
        key = choice.person
        if choice.source:
            candidate = resolve(candidates, choice.source, "person", choice.confirmed)
            key = candidate.object_id
        if key:
            require(key in people and people[key].status != "unavailable")
        if not key and not candidate:
            raise HTTPException(422, "Missing candidate")
        identity = key or (candidate.source.module_id, candidate.source.entry_id)
        require(identity not in seen)
        seen.add(identity)
        plan.append((key, candidate, choice.purpose))
    for key, candidate, purpose in plan:
        if not key:
            key = create_object(db, cid, "person", None, "", candidate)
            result.created += 1
        result.ids.append(key)
        if not db.get(HostAppearance, (cid, scene.id, key)):
            db.add(HostAppearance(campaign_id=cid, scene=scene.id, person=key, purpose=purpose,
                                  revision=state.revision+1))
            result.added += 1


def person_action(db, state, body, result):
    cid = state.campaign_id
    require(body.person)
    key = body.person
    result.ids = [key]
    if body.action == "remove":
        require(body.target)
        row = db.get(HostAppearance, (cid, body.target, key))
        require(row)
        db.delete(row)
        return
    obj = catalog(db, state.owner, cid)[0].get(key)
    require(obj and obj.kind == "person" and obj.status != "unavailable")
    if body.source:
        require(body.source == obj.source)
    if body.action == "attitude":
        require("body" in body.model_fields_set)
        detail = db.get(HostDetail, (cid, key))
        if not detail:
            detail = HostDetail(campaign_id=cid, id=key)
            db.add(detail)
        detail.override = body.body.strip() or None
        detail.baseline = obj.original_attitude if detail.override else None
        db.get(HostObject, (cid, key)).revision += 1
    else:
        session = open_session(db, cid, body.session_id)
        require(state.place and session.place == state.place)
        db.add(
            HostMeeting(
                campaign_id=cid,
                person=key,
                id=str(body.request_id),
                session_id=session.id,
                place=state.place,
                label=obj.label,
                attitude=obj.attitude,
            )
        )
        result.added = 1


def apply(db, state, body, result):
    cid = state.campaign_id
    action = body.action
    key = body.target
    item = db.get(HostObject, (cid, key)) if key else None
    if key is not None:
        require(item and item.kind in ("place", "scene"))
    if action == "note":
        if not body.body.strip():
            raise HTTPException(422, "Empty note")
        if body.note_id is not None:
            note = db.get(HostPreparationNote, body.note_id)
            require(note and note.campaign_id == cid)
        else:
            note = HostPreparationNote(id=str(uuid4()), campaign_id=cid)
            db.add(note)
            result.created = 1
        note.body = body.body
        note.target = key
        result.ids = [note.id]
    elif action in ("place", "scene"):
        require(
            (action == "scene" and item and item.kind == "place")
            or (action == "place" and not item)
        )
        require(bool(body.label.strip()) != bool(body.source))
        origin = None
        if body.source:
            origin = resolve(catalog(db, state.owner, cid)[1], body.source, action, True)
            if origin.object_id:
                require(db.get(HostObject, (cid, origin.object_id)).parent == key)
                result.ids = [origin.object_id]
                return
        result.ids = [create_object(db, cid, action, key, body.label.strip(), origin)]
        result.created = 1
    elif action == "focus":
        require("target" in body.model_fields_set)
        state.focus = key
        result.ids = [key] if key else []
    elif action == "arrive":
        require(item and item.kind == "place")
        session = open_session(db, cid, body.session_id)
        state.place = session.place = key
        result.ids = [key]
    elif action in ("person", "cast"):
        cast(db, state, body, result)
    else:
        person_action(db, state, body, result)


def update(db: Session, user, cid: str, body: PrepAction, *, commit=True) -> PrepReceipt:
    lock_writes(db)
    old, digest = authorize(db, user, cid, body)
    if old:
        return PrepReceipt.model_validate(old.result)
    state = db.get(HostState, cid)
    if not state:
        state = HostState(campaign_id=cid, owner=user.id, revision=0)
        db.add(state)
        db.flush()
    require(state.revision == body.revision)
    result = PrepReceipt(
        request_id=str(body.request_id),
        revision=state.revision + 1,
        action=body.action,
        created=0,
        added=0,
        ids=[],
    )
    apply(db, state, body, result)
    state.revision = result.revision
    db.add(
        HostReceipt(
            actor=user.id,
            campaign_id=cid,
            request_id=result.request_id,
            action="prepare",
            fingerprint=digest,
            result=result.model_dump(),
        )
    )
    if commit:
        db.commit()
    else:
        db.flush()
    return result
