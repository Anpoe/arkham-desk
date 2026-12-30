"""End-to-end tests through the signed-in desktop bridge and isolated library."""

from uuid import uuid4

from backend.tests.test_prep_mcp_flow import (
    local as local,
    client as client,
    desk as desk,
    game as game,
)
from backend.tests.test_prep_pipeline import chapter, pipeline as pipeline
from backend.routers import prep_worker


def output(stage, source, index=0):
    if stage == "read":
        return dict(
            summary="钟楼", quote="钟楼" if index == 0 else "钟声", entities=["钟楼"], questions=[]
        )
    if stage == "plan":
        return dict(
            overview="调查钟楼",
            timeline=["听见脚步"],
            motives=[],
            clues=["值班簿"],
            choices=["调查脚步"],
            risks=["错过脚步"],
            tools={k: "核对" for k in ["地图", "资料", "展示", "日程", "遭遇", "随机表"]},
        )
    if stage == "archive":
        card = (
            dict(
                id="scene",
                kind="场景",
                name="调查钟楼",
                order=1,
                text="【场景描述】\n听见脚步",
                quote="钟楼",
                disclosure="[直接]进入钟楼→听见脚步",
                links=[dict(to="event", label="包含事件")],
            )
            if index == 0
            else dict(
                id="event",
                kind="事件",
                name="钟声",
                text="钟声响起",
                order=1,
                quote="钟声响起",
                links=[dict(to="scene", label="属于场景")],
            )
        )
        plans = (
            []
            if index
            else [dict(kind="cue", name="钟楼", entries=["scene"], trigger="入场", quote="钟楼")]
        )
        return dict(cards=[card], plans=plans, chapter=chapter(source).model_dump(mode="json"))
    if stage == "review":
        return dict(checked=["scene" if index == 0 else "event"], finding="已核对")
    return dict(
        opening="钟楼", failure="没听清", alternate="查记录", untested=["角色"], blockers=[]
    )


def test_unified(local):
    import json

    c, user, connect, spec = local
    _, call = connect()

    def run(action, key=None, **kw):
        return call(action=action, task_id=key, arguments=kw)

    assert run("locate", module="雾港")["state"] == "ambiguous"
    assert run("locate", module="src")["state"] == "full"
    assert len(run("templates", system="dnd")["templates"]) == 16
    assert len(run("templates", system="coc")["templates"]) == 15
    spec.update(max_requests=10, unified=True)
    task = run("create", **spec)
    key = task["id"]
    assert run("locate", module="src")["state"] == "resume"
    assert "error" in run("create", **(spec | dict(request_id=str(uuid4()))))
    for i, stage in enumerate(
        ["read", "read", "plan", "archive", "archive", "review", "review", "rehearse"]
    ):
        rid = str(uuid4())
        part = run("continue", key, request_id=rid, offset=i)
        assert part["stage"] == stage, part
        answer = output(
            stage,
            part["source"],
            part["context"].get("index", 0) if stage == "read" else (i - 3) % 2,
        )
        if i == 0:
            assert "error" in run(
                "submit", key, request_id=rid, draft=json.dumps(answer | {"quote": "伪造"})
            )
            assert run("reread", key, index=1, reason="核对")["pending"] == rid
        result = run("submit", key, request_id=rid, draft=json.dumps(answer))
        assert result.get("offset") == i + 1, result
    assert result["stage"] == "delivered", result
    assert run("report", key)["audit"]["cards"] == 2
    edition = run("publish", key, revision=3)
    mid = edition["module"]
    assert run("publish", key, revision=3) == edition
    assert run("locate", module=mid)["state"] == "editable"

    def scene():
        return call("arkham_scene_library", module=mid, entry_id="scene")["entry"]

    before = scene()
    assert before["order"] == 1 and before["sources"][0]["page"] == 1
    proposal = run(
        "propose",
        module=mid,
        revision=4,
        request_id=str(uuid4()),
        instruction="改披露",
        changes=[dict(id="scene", fields=dict(disclosure="[直接]进门→听见脚步"))],
    )
    assert scene() == before
    url = "/table/prep-tasks/edits/" + proposal["id"]
    assert c.post(url + "/apply", json=dict(module=mid)).is_success
    assert scene() == before | dict(disclosure="[直接]进门→听见脚步")
    assert run("report", key)["version"] != result["version"]
    assert c.post(url + "/undo", json=dict(module=mid)).is_success
    assert scene() == before
    assert run("report", key)["version"] == result["version"]
    assert run("locate", module="src")["edition"] == mid
    assert run("report", key)["audit"]["plans"] == 1
    assert "error" in call(
        "arkham_save_entries",
        module=mid,
        revision=6,
        entries=[dict(id="b", name="改编", kind="人物", text="擅自新增")],
    )
    args = dict(module=mid, revision=6, instruction="为钟楼补一句朗读", mode="performance")
    patch = dict(
        request_id=str(uuid4()),
        **args,
        additions=[
            dict(
                id="voice",
                kind="便签",
                name="钟楼朗读",
                text="远处传来回声。",
                links=[dict(to="scene", label="用于")],
            )
        ],
    )
    assert "error" in run("propose", **patch)
    consent = c.post(
        "/table/prep-tasks/edits/proposals/authorize", json=dict(**args, targets=["scene"])
    )
    assert consent.is_success, consent.text
    patch["consent"] = consent.json()["id"]
    assert "error" in run("propose", **(patch | dict(mode="adaptation")))
    creative = run("propose", **patch)
    assert creative["state"] == "pending", creative
    assert "error" in run("propose", **(patch | dict(request_id=str(uuid4()))))
    url = "/table/prep-tasks/edits/" + creative["id"]
    assert c.post(url + "/apply", json=dict(module=mid)).is_success
    assert (
        "AI 演出稿" in call("arkham_scene_library", module=mid, entry_id="voice")["entry"]["tags"]
    )
    assert c.post(url + "/undo", json=dict(module=mid)).is_success
    assert call("arkham_scene_library", module=mid, entry_id="voice")["entry"] is None


def test_locate_import_links(local):
    _, _, connect, _ = local
    _, call = connect()
    assert call(action="locate", arguments=dict(module="别的书"))["state"] == "missing"
    args = dict(title="别的书", system="dnd", revision=3, source="一间房")
    result = call(action="import_source", arguments=args)
    mid = result["module"]
    assert call(action="import_source", arguments=args)["module"] == mid
    row = dict(
        id="s",
        name="探索房间",
        kind="场景",
        text="调查",
        order=1,
        branches=[dict(to="b", label="发现")],
        facts=[dict(label="地点", text="房间", related=["b"])],
    )
    b = dict(id="b", name="房间", kind="地点", text="一间房")

    def save(**kwargs):
        return call("arkham_save_entries", module=mid, revision=4, entries=[row | kwargs, b])

    assert "error" in save(disclosure="[困难成功]看→发现")
    assert "error" in save(branches=[dict(to="z", label="未知")])
    assert save()["revision"] == 5
    read = call("arkham_scene_library", module=mid, entry_id="s")["entry"]
    assert read["facts"][0]["related"] == ["b"] and read["branches"] == row["branches"]


def test_worker(pipeline, monkeypatch):
    from backend.services import prep_stages

    c, _, create = pipeline
    seen = []

    async def ask(req, prompt, data, schema, **kwargs):
        stage = next(k for k, v in prep_stages.STAGES.items() if v[0] is schema)
        seen.append(stage)
        return schema.model_validate(output(stage, data["source"], data["context"].get("index", 0)))

    monkeypatch.setattr(prep_worker.table, "ask", ask)
    url, task = create(unified=True)
    assert task["state"] == "completed", task
    assert seen == ["read", "read", "plan", "archive", "archive", "review", "review", "rehearse"]
    r = c.post(url + "/delivery/report", json={"revision": 3})
    assert r.json()["audit"]["simulation"]["checks"] >= 2, r.text


def test_all_template_fields_and_book_import(local, monkeypatch):
    from backend.mcp_server.tools import library
    from backend.routers.books import pages
    from backend.routers import table

    _, user, connect, _ = local
    _, call = connect()
    monkeypatch.setattr(
        library, "load_book", lambda ctx, key: {"title": "test-" + key, "page_count": 2}
    )

    def read(book_id, page_num, current_user, db):
        assert current_user.id == user.id
        return dict(text="灰港" + str(page_num))

    monkeypatch.setattr(pages, "get_page_text", read)
    rev = 3
    for system in ("coc", "dnd"):
        imported = call(
            action="import_book",
            arguments=dict(book_id=system, last=2, system=system, revision=rev),
        )
        assert "module" in imported, imported
        mid = imported["module"]
        rev += 1
        defs = call(action="templates", arguments=dict(system=system))
        assert defs["templates"] == table.tools_for(system)
        rows = []
        for kind, t in defs["templates"].items():
            sample = "\n".join("【" + sec["label"] + "】\n灰港" for sec in t.get("sections", []))
            if kind == "随机表":
                sample = "|d2|结果|说明|\n|---|---|---|\n|1|甲||\n|2|乙||"
            row = dict(
                id=kind,
                name=kind + "示例",
                kind=kind,
                text=sample,
                page=1,
                pages=[1],
                quote="灰港",
                sources=[dict(bookId=system, page=1, quote="灰港")],
                tags=["示例"],
            )
            for field in t["fields"]:
                if field == "disclosure":
                    row[field] = "[直接]抵达→看见灰港"
                elif field == "global":
                    row[field] = True
                elif field == "order":
                    row[field] = 1
                elif field == "branches":
                    row[field] = [dict(to="结局", label="离开")]
                elif field not in row and field != "links":
                    row[field] = "样本"
            rows.append(row)
        saved = call("arkham_save_entries", module=mid, revision=rev, entries=rows)
        assert saved["revision"] == rev + 1, saved
        rev += 1
        for row in rows:
            readback = call("arkham_scene_library", module=mid, entry_id=row["id"])["entry"]
            assert all(readback[k] == v for k, v in row.items()), readback
