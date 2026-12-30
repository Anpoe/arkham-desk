"""Prepared plans use the original grant and only the projected scene IDs."""

from contextlib import closing
from copy import deepcopy
import sqlite3
from uuid import uuid4

import pytest

from backend.routers import table_data, table_host
from backend.services import (
    atlas,
    host_media,
    prep_media,
    prop_actions,
    keeper_store,
    prep_launch,
    prep_tasks,
)
from backend.tests.test_prep_pipeline import (
    ACTOR,
    TEXT,
    URL,
    client as client,
    game as game,
    pipeline as pipeline,
    prep,
    wait,
)
from backend.tests.test_table_data import save


def source():
    return dict(
        title="雾港",
        system="coc",
        documents=[dict(id="d", text=TEXT)],
        entries=[
            dict(
                id="tower",
                kind="场景",
                name="钟楼",
                secret=False,
                text="幕后秘密",
                links=[dict(to="guard", label="值守")],
            ),
            dict(id="guard", kind="怪物", name="守卫", text="幕后秘密", identity="幕后身份"),
            dict(
                id="witness",
                kind="人物",
                name="证人",
                text="幕后秘密",
                links=[dict(to="tower", label="住处")],
            ),
        ],
        assets=[
            dict(
                id="scene",
                entryId="tower",
                public=True,
                kind="gallery",
                digest="a" * 64,
                title="幕后图名",
            ),
            dict(id="secret", entryId="tower", public=False, kind="gallery", digest="b" * 64),
        ],
        resources=[
            dict(id="theme", kind="audio", public=True, title="幕后曲名"),
            dict(id="floor", kind="map", title="幕后底图"),
            dict(id="guard-token", kind="token", title="幕后棋子"),
        ],
        scenePlans=[
            dict(
                id="intro",
                name="幕后方案",
                kind="cue",
                ready=True,
                trigger="揭露",
                entries=["tower"],
                media=["gallery:scene", "audio:theme"],
                notes="幕后备注",
                related=["letter", "skip"],
            ),
            dict(
                id="letter",
                name="信件",
                kind="panel",
                ready=True,
                trigger="解谜",
                entries=["witness"],
                panel=dict(kind="document", text="公开信"),
                related=["intro"],
            ),
            dict(
                id="skip", name="预览", kind="cue", ready=False, trigger="预览", entries=["tower"]
            ),
            dict(
                id="no",
                name="未公开",
                kind="cue",
                ready=True,
                trigger="看见",
                entries=["tower"],
                media=["gallery:secret"],
            ),
            dict(
                id="floor",
                name="布阵",
                kind="explore",
                ready=True,
                trigger="进入",
                entries=["tower"],
                publicMap="map:floor",
                media=["map:floor"],
                units=[
                    dict(
                        entry="guard",
                        side="敌方",
                        token="token:guard-token",
                        x=33,
                        y=26,
                        hidden=True,
                    )
                ],
            ),
        ],
    )


def prepare(c, module):
    assert save(c, 2, "modules", "src", module).is_success
    response = c.post(
        URL,
        json=dict(
            request_id=str(uuid4()),
            automatic=True,
            service="test",
            module="src",
            document="d",
            minutes=15,
            max_requests=10,
            revision=3,
            allow_map=True,
            allow_media=True,
        ),
    )
    assert response.is_success, response.text
    url = URL + "/" + response.json()["id"]
    job = wait(c, url)
    assert job["state"] == "completed", job
    return url, dict(version=job["version"], members=[dict(actor=ACTOR, updated=None)])


def test_handoff_projects_only_authorized_current_material(pipeline):
    c, _, _ = pipeline
    module = source()
    plan = atlas.Plan(
        start="door",
        rooms=[
            atlas.Room(
                id="door",
                name="钟楼",
                entry="tower",
                points=atlas.rectangle(1, 2),
            )
        ],
    )
    with closing(table_data.connect()) as db, db:
        version = atlas.save(db, "one", "src", plan)
    module["mapVersion"] = version
    module["scenePlans"][-1]["mapVersion"] = version
    url, team = prepare(c, module)
    preview = c.post(url + "/launch", json=team).json()
    assert preview["handoff"] == dict(plans=3, media=2, pending=1)
    assert "幕后" not in str(preview)
    team["confirmation"] = preview["confirmation"]
    branch = c.post(url + "/launch", json=team).json()["branch"]
    data = c.get("/table/library").json()
    shell = next(m for m in data["modules"] if m.get("prepared"))
    assert "幕后" not in str(shell) and "scenePlans" not in shell
    assert "guard-token" not in str(shell)
    user = prep.CurrentUser("one", "one", "admin")
    _, _, doc = table_host.snapshot(
        user,
        table_host.Command(branch=branch, action="start", token=uuid4(), revision=data["revision"]),
    )
    names = {e["name"]: e for e in doc["entries"]}
    where = names["钟楼"]["id"]
    guard = names["守卫"]["id"]
    assert where != "tower" and guard != "guard"
    assert names["钟楼"]["links"] == [dict(to=guard, label="值守")]
    assert names["证人"]["links"] == [dict(to=where, label="住处")]
    assert names["守卫"]["identity"] == "幕后身份"
    assert doc["prepAssets"]["issues"][0]["id"] == "no"
    plans = prop_actions.prepared(doc)
    assert set(plans) == {"intro", "letter", "floor"}
    assert plans["intro"]["related"] == ["letter"]
    assert plans["intro"]["entries"] == [where]
    assert plans["floor"]["units"][0]["entry"] == guard
    assert plans["floor"]["mapVersion"] == doc["mapVersion"] != version
    with closing(table_data.connect()) as db:
        assert atlas.load(db, "one", doc["id"], doc["mapVersion"]).rooms[0].entry == where
        assert atlas.load(db, "one", "src", version).rooms[0].entry == "tower"
    assert prop_actions.panel_arguments(doc, "letter", "item", "")["text"] == "公开信"
    media = host_media.catalog(doc, dict(scene="钟楼"), True)
    assert {a["id"] for a in media.values()} == {"scene", "theme"}
    assert not host_media.catalog(doc, dict(scene="序章"), False)
    assert prop_actions.find_plans(doc, media, "幕后方案", 0)["plans"][0]["publicMedia"] == list(
        media
    )
    result = {}
    assert prop_actions.show_deployment(doc, media, result, "floor", None)["queued"]
    assert result["media"]["deployment"] == []
    assert "guard-token" not in str(result)


def test_plan_changed_after_preview(pipeline):
    c, _, _ = pipeline
    module = source()
    # Avoid attempting metadata lookup for an optional original map in this check.
    module["resources"] = module["resources"][:1]
    url, team = prepare(c, module)
    team["confirmation"] = c.post(url + "/launch", json=team).json()["confirmation"]
    module["scenePlans"][0]["ready"] = False
    assert save(c, 3, "modules", "src", module).is_success
    assert c.post(url + "/launch", json=team).status_code == 409


def copied(module, **scope):
    book = dict(entries=deepcopy(module["entries"]), card={}, public=prep_media.collect(module))
    task = dict(spec=scope, handoff_hash=prep_media.source_hash(module))
    prep_media.attach(book, module, task, prep_media.bind_entries(module, book), None)
    return book


@pytest.mark.parametrize(
    "spec",
    [
        dict(allow_map=False, allow_media=False),
        dict(allow_map=True, allow_media=True, original_only=True),
    ],
)
def test_no_plan_grant(spec):
    book = copied(source(), **spec)
    assert book["scenePlans"] == []
    assert not book["deploymentResources"]
    assert all("id" not in item for item in book["pendingAssets"])


def test_reject_malformed_ambiguous_and_wrong_version():
    module = source()
    module["entries"].append(dict(module["entries"][0], id="another"))
    module["scenePlans"][-1]["mapVersion"] = "wrong"
    module["scenePlans"][1]["panel"]["answer"] = "private"
    assert not prep_media.collect(module)["assets"]
    book = copied(module, allow_media=True, allow_map=True)
    assert book["scenePlans"] == []
    assert book["card"]["handoff"]["pending"] == 4


def test_new_edition_cannot_widen_the_original_grant():
    module = source()
    current = copied(module, allow_media=True, allow_map=False)
    current["mapVersion"] = "original"
    new = deepcopy(module)
    new["assets"][1]["public"] = True
    edition = copied(new, allow_media=True, allow_map=True)
    prep_media.for_update(edition, current)
    assert {row["id"] for row in edition["scenePlans"]} == {"intro", "letter"}
    assert edition["mapVersion"] == "original"
    assert not edition["deploymentResources"]
    assert not any(a["id"] == "secret" for a in edition["public"]["assets"])


def test_narrower_edition_keeps_private_checkpoint_and_hides_assets():
    module = source()
    root = copied(module, allow_media=True, allow_map=True)
    root["system"] = "coc"
    raw = prep_tasks.encode(root)
    version = prep_tasks.digest(raw)
    shell = dict(id="module", title="测试", system="coc")
    game = dict(
        id="b", moduleId="module", state=dict(actors=[ACTOR]), turns=[{"_origin": {"id": "open"}}]
    )
    with closing(sqlite3.connect(":memory:")) as db:
        from backend.routers import prep_worker

        keeper_store.schema(db)
        prep_worker.schema(db)
        prep_tasks.begin(db)
        db.execute("CREATE TABLE prep_bindings(owner TEXT,module TEXT,task TEXT)")
        db.execute("INSERT INTO prep_bindings VALUES('one','module','task')")
        db.execute("INSERT INTO prep_books VALUES('one','task',?,?)", (version, raw))
        db.execute(
            "INSERT INTO prep_tasks VALUES('one','task','x',?)",
            (prep_tasks.encode(dict(id="task", version=version, initial={})),),
        )
        original = prep_launch.private_module(db, "one", shell, "b")
        assert original["assets"] and original["resources"]
        # Checkpoint from an installation that did not have prepScope fields.
        old = {k: v for k, v in original.items() if not k.startswith("prepScope")}
        journal = keeper_store.Journal("one", game, "g", 1, None, old)
        fresh = deepcopy(root)
        fresh.pop("public")
        fresh["deploymentResources"] = {}
        prep_media.for_update(fresh, root)
        raw = prep_tasks.encode(fresh)
        revised = prep_tasks.digest(raw)
        db.execute("CREATE TABLE prep_editions(owner TEXT,module TEXT,version TEXT,body TEXT)")
        db.execute("INSERT INTO prep_editions VALUES('one','module',?,?)", (revised, raw))
        state = dict(_scope=journal.scope, prepEdition=revised, memories=[{"value": "分支证据"}])
        db.execute(
            "INSERT INTO keeper_history VALUES('one','b','module',1,'open',?)",
            (prep_tasks.encode(state),),
        )
        current = prep_launch.private_module(db, "one", shell, "b")
        assert not current["assets"] and not current["resources"]
        assert not host_media.catalog(current, dict(scene="钟楼"), True)
        narrowed = keeper_store.Journal("one", game, "g", 1, None, current)
        assert narrowed.scope == journal.scope
        assert narrowed.restore(state)["memories"][0]["value"] == "分支证据"
        spoof = dict(id="other", prepScopeAssets=["forged"], prepScopeResources=["forged"])
        assert prep_launch.private_module(db, "one", spoof, "b") == {"id": "other"}
