import json
from uuid import uuid4
import pymupdf
from backend.tests.test_unified_prep import (
    local as local,
    client as client,
    game as game,
    desk as desk,
    output,
)


def pdf():
    with pymupdf.open() as doc:
        page = doc.new_page(width=400, height=400)
        page.draw_rect((80, 80, 240, 240), fill=(1, 0, 0))
        page.insert_text((20, 25), "Page one")
        page = doc.new_page()
        page.insert_text((20, 25), "Page two")
        return doc.tobytes()


def test_images(local, monkeypatch, tmp_path):
    c, user, connect, spec = local
    _, call = connect()
    base = "/table/prep-tasks/images/"
    src = c.post(
        base + "upload",
        data=dict(module="src", document="d"),
        files=dict(file=("sample.pdf", pdf())),
    )
    assert src.is_success, src.text
    key = src.json()["source_id"]
    spec.update(
        unified=True,
        max_requests=10,
        visual_id=key,
        visual_limit=4,
        visual_pixels=10000000,
        visual_service="client",
    )

    def run(action, task_id=None, **kwargs):
        return call(action=action, task_id=task_id, arguments=kwargs)

    assert "error" in run("create", **spec)
    assert c.post(
        base + "confirm", json=dict(source_id=key, service="client", revision=3)
    ).is_success
    assert c.post(base + "confirm", json=dict(source_id=key, revision=3, revoke=True)).is_success
    assert not run("visual_sources", module="src")
    assert c.post(
        base + "confirm", json=dict(source_id=key, service="client", revision=3)
    ).is_success
    assert run("visual_sources", module="src")[0]["visual_id"] == key
    row = run("create", **spec)
    assert not run("visual_sources", module="src")
    assert "id" in row, row
    t = row["id"]
    assert "error" in run("continue", t, request_id=str(uuid4()), offset=0)
    r = str(uuid4())
    assert run("visual_claim", t, request_id=r)["work"]["items"] == [1]
    assert "error" in run("visual_view", t, request_id=r, page=2)
    assert run("visual_view", t, request_id=r)["labels"][0]["page"] == 1
    assert run("visual_view", t, request_id=r)["reused"]
    region = dict(
        title="钟楼",
        category="地图",
        box=[0.15, 0.15, 0.5, 0.5],
        evidence="可见建筑",
        subject="调查钟楼",
    )
    ans = dict(pages=[dict(page=1, finding="图", regions=[region])])
    assert run("visual_regions", t, request_id=r, answer=ans)["state"] == "done"
    row = run("visual_status", t)
    a = row["assets"][0]
    r = str(uuid4())
    run("visual_claim", t, request_id=r)
    assert run("visual_view", t, request_id=r)["kind"] == "reviews"
    assert (
        run(
            "visual_review",
            t,
            request_id=r,
            answer=dict(reviews=[dict(asset=a["id"], result="接受", reason="完整")]),
        )["state"]
        == "done"
    )
    maps = run("map_list", t)
    sheet = maps["sheets"][0]["id"]
    window = dict(
        sheet=sheet, version=maps["version"], box=[0.05, 0.05, 0.8, 0.8], request_id=str(uuid4())
    )
    assert run("map_view", t, **window)["labels"][0]["id"] == a["id"]
    assert run("map_view", t, **window)["reused"]
    for i in range(8):
        rid = str(uuid4())
        part = run("continue", t, request_id=rid, offset=i)
        answer = output(
            part["stage"], part["source"], part["context"].get("index", 0) if i < 2 else (i - 3) % 2
        )
        result = run("submit", t, request_id=rid, draft=json.dumps(answer))
        assert "error" not in result, result
    catalog = run("map_list", t)
    mpath = "/table/prep-tasks/" + t + "/maps/"

    def maps_api(action, **data):
        res = c.post(mpath + action, json=data)
        assert res.is_success, res.text
        return res.json()

    assert maps_api("map_list")["extra"] == 1
    changes = dict(
        sheet=sheet,
        version=catalog["version"],
        request_id=str(uuid4()),
        evidence="核对地图标题",
        title="钟楼一层",
    )
    assert "error" in run("map_patch", t, enable=True, **changes)
    assert run("map_patch", t, **changes)["request_id"]
    assert maps_api("map_inspect", sheet=sheet)["proposal"]["sheet"]["title"] == "钟楼一层"
    args = dict(
        sheet=sheet,
        version=catalog["version"],
        entry=changes["request_id"],
        request_id=str(uuid4()),
    )
    version = maps_api("apply", **args)["version"]
    assert maps_api("apply", **args)["reused"]
    assert version != catalog["version"]
    assert (
        maps_api("undo", sheet=sheet, version=version, request_id=str(uuid4()))["version"]
        == catalog["version"]
    )
    assert run("publish", t, revision=3)["module"]
    pid = str(uuid4())
    enable = dict(
        sheet=sheet,
        version=catalog["version"],
        request_id=pid,
        mode="探索",
        evidence="一层入口",
        enable=True,
        plan=dict(
            start="r",
            rooms=[
                dict(
                    id="r", name="密室", points=[[0, 0], [4, 0], [4, 4], [0, 4]], source="钟楼入口"
                )
            ],
        ),
    )
    maps_api("map_patch", **enable)
    projection = maps_api("map_inspect", sheet=sheet)["proposal"]["trial"]["player"]
    assert "密室" not in json.dumps(projection, ensure_ascii=False)
    approved = maps_api(
        "apply",
        sheet=sheet,
        version=catalog["version"],
        entry=pid,
        request_id=str(uuid4()),
        revision=4,
    )
    assert approved["revision"] == 5
    assert maps_api("map_list")["default"] == sheet
    assert (
        maps_api(
            "undo", sheet=sheet, version=approved["version"], revision=5, request_id=str(uuid4())
        )["revision"]
        == 6
    )
    row = run("visual_status", t)
    assert row["assets"][0]["map_input"]["pages"] == [1]
    assert row["assets"][0]["entries"] == ["scene"]
    patch = dict(
        request_id=str(uuid4()),
        asset=a["id"],
        version=1,
        region=region | dict(box=[0.1, 0.1, 0.6, 0.6]),
    )
    assert run("visual_patch", t, **patch)["before"] == row["assets"][0]
    for name in ("apply", "undo"):
        res = c.post(base + t + "/" + name, json=patch)
        assert res.is_success, res.text
        patch["version"] += 1
    assert run("visual_status", t)["assets"] == row["assets"]
    from backend.routers import table_media

    monkeypatch.setattr(table_media, "_draft_dir", lambda owner: tmp_path)
    published = []

    def publish(db, folder, work, item):
        published.append(item)
        return dict(id="shared-test", kind="map")

    monkeypatch.setattr(table_media, "_publish", publish)
    for _ in range(2):
        response = c.post(base + t + "/share", json=dict(asset=a["id"], version=1, revision=6))
        assert response.is_success, response.text
    assert len(published) == 1
    assert c.post(base + t + "/shelf", json=dict(section="地图")).json()["assets"][0]["thumb"]


def test_auto_images(local, monkeypatch):
    from backend.services import prep_visual as visual, prep_stages
    from backend.routers import prep_worker
    from backend.tests.test_prep_pipeline import wait

    c, _, _, spec = local
    base = "/table/prep-tasks"
    key = c.post(
        base + "/images/upload",
        data=dict(module="src", document="d"),
        files=dict(file=("sample.pdf", pdf())),
    ).json()["source_id"]
    calls = []

    async def ask(req, prompt, data, schema, **kw):
        stage = next(k for k, v in prep_stages.STAGES.items() if v[0] is schema)
        return schema.model_validate(output(stage, data["source"], data["context"].get("index", 0)))

    async def recognize(out, cfg):
        calls.append(out["kind"])
        if out["kind"] == "pages":
            return visual.Answer(
                pages=[
                    dict(
                        page=1,
                        finding="印章",
                        regions=[
                            dict(
                                category="线索",
                                title="图章",
                                evidence="红色",
                                box=[0.15, 0.15, 0.5, 0.5],
                            )
                        ],
                    )
                ]
            ), {}
        return visual.Answer(
            reviews=[dict(asset=out["labels"][0]["id"], result="接受", reason="无残边")]
        ), {}

    monkeypatch.setattr(prep_worker, "provider", lambda *a: ({"service": "client"}, {}))
    monkeypatch.setattr(prep_worker.table, "ask", ask)
    monkeypatch.setattr(visual, "recognize", recognize)
    for i in range(2):
        spec.update(
            unified=True,
            automatic=True,
            max_requests=10,
            visual_id=key,
            visual_limit=2,
            visual_pixels=10000000,
            visual_service="client",
            request_id=str(uuid4()),
            rebuild=bool(i),
        )
        row = c.post(base, json=spec)
        assert row.is_success, row.text
        task = wait(c, base + "/" + row.json()["id"])
        assert task["state"] == "completed", task
        assert task["visual"]["used"] == 2 - 2 * i
    assert calls == ["pages", "reviews"]


def test_scoped_images(local):
    from backend.tests.test_prep_tasks import pair, call, MCP

    c, _, _, spec = local
    base = "/table/prep-tasks"
    key = c.post(
        base + "/images/upload",
        data=dict(module="src", document="d"),
        files=dict(file=("sample.pdf", pdf())),
    ).json()["source_id"]
    spec.update(
        unified=True,
        structured=True,
        service="local",
        max_requests=10,
        visual_id=key,
        visual_limit=1,
        visual_pixels=10000000,
        visual_service="local",
    )
    row = c.post(base, json=spec)
    assert row.is_success, row.text
    url = base + "/" + row.json()["id"]
    h = pair(c, url)
    rid = str(uuid4())
    assert call(c, h, "visual_claim", request_id=rid)["state"] == "claimed"
    r = c.post(
        MCP,
        headers=h,
        json=dict(
            jsonrpc="2.0",
            id=1,
            method="tools/call",
            params=dict(name="arkham_prep_visual_view", arguments=dict(request_id=rid)),
        ),
    )
    blocks = r.json()["result"]["content"]
    assert blocks[1]["type"] == "image" and "base64" not in blocks[0]["text"]
    assert "error" in call(c, h, "visual_view", request_id=rid, offset=1)
    c.post(url + "/revoke")
    assert c.post(MCP, headers=h, json={}).status_code == 401


def test_visual_only(local, monkeypatch):
    from backend.tests.test_prep_tasks import pair, call
    from backend import ocr
    from PIL import Image
    import io

    c, user, _, spec = local
    base = "/table/prep-tasks"
    monkeypatch.setattr(ocr, "ocr_available", lambda: False)
    buf = io.BytesIO()
    img = Image.new("RGB", (800, 800), "white")
    img.paste("blue", (150, 200, 400, 600))
    img.save(buf, "PNG")
    with pymupdf.open() as doc:
        page = doc.new_page(width=400, height=400)
        page.insert_image(page.rect, stream=buf.getvalue())
        doc.new_page()
        scan = doc.tobytes()
    result = c.post(
        base + "/images/upload",
        data=dict(module="src", document="@source", pages="[1]"),
        files=dict(file=("scan.pdf", scan)),
    )
    assert result.is_success, result.text
    key = result.json()["source_id"]
    assert result.json()["no_text"] == [1]
    spec.update(
        document="@source",
        unified=True,
        structured=True,
        visual_only=True,
        service="local",
        visual_id=key,
        visual_limit=2,
        visual_pixels=10000000,
        visual_service="local",
    )
    row = c.post(base, json=spec)
    assert row.is_success, row.text
    t = row.json()["id"]
    url = base + "/" + t
    h = pair(c, url)
    rid = str(uuid4())
    assert "error" in call(c, h, "continue", request_id=rid, offset=0)
    call(c, h, "visual_claim", request_id=rid)
    assert call(c, h, "visual_view", request_id=rid)["kind"] == "pages"
    region = dict(
        category="线索", title="扫描插图", box=[0.15, 0.15, 0.5, 0.7], evidence="蓝色", spread=True
    )
    ans = dict(pages=[dict(page=1, finding="扫描图", regions=[region])])
    assert "error" in call(c, h, "visual_regions", request_id=rid, answer=ans)
    region.update(spread=False)
    assert call(c, h, "visual_regions", request_id=rid, answer=ans)["state"] == "done"
    rid = str(uuid4())
    call(c, h, "visual_claim", request_id=rid)
    a = call(c, h, "visual_view", request_id=rid)["labels"][0]
    assert (
        call(
            c,
            h,
            "visual_review",
            request_id=rid,
            answer=dict(reviews=[dict(asset=a["id"], result="接受", reason="完整")]),
        )["state"]
        == "done"
    )
    assert c.get(url).json()["state"] == "completed"
    shelf = c.post(base + "/images/" + t + "/shelf", json={}).json()
    assert shelf["assets"][0]["thumb"]
    assert not shelf["can_share"]
    assert c.post(base + "/images/" + t + "/shelf", json={"section": "地图"}).json()["total"] == 0
    assert c.post(base, json=spec | dict(request_id=str(uuid4()))).json()["visual"]["used"] == 0


def test_automatic_matching_grant(local):
    c, user, connect, spec = local
    _, call = connect()
    base = "/table/prep-tasks/images/"
    key = c.post(base+"upload",data=dict(module="src",document="d"),
                 files=dict(file=("scan.pdf",pdf()))).json()["source_id"]
    assert c.post(base+"confirm",json=dict(source_id=key,service="client",revision=3)).is_success
    spec.update(unified=True,max_requests=10)
    row = call(action="create",arguments=spec)
    assert row["spec"]["visual_id"] == key and row["visual"]["work"]
    assert call(action="create",arguments=spec)["id"] == row["id"]
    assert not call(action="visual_sources",arguments={"module":"src"})

def test_book_preflight_uses_only_explicit_desktop_pairing(local, monkeypatch, tmp_path):
    from backend.services import prep_visual as visual
    c, user, connect, spec = local
    path = tmp_path / "sample.pdf"
    path.write_bytes(pdf())
    monkeypatch.setattr(visual, "book_source", lambda u, a: visual.inspect(u, a, path))
    monkeypatch.setattr(visual, "verify_access", lambda u, s: None)
    _, legacy = connect()
    _, paired = connect(prep_images=True)
    _, other = connect(prep_images=True)
    args = dict(module="src", document="d", book_id="fixture", pages=[1,2])
    assert not legacy(action="visual_preflight",arguments=args).get("session_authorized")
    result = paired(action="visual_preflight",arguments=args)
    assert result["session_authorized"]
    spec.update(unified=True, max_requests=10, visual_id=result["visual_id"],
                visual_limit=4, visual_pixels=10000000, visual_service="client")
    assert "error" in other(action="create",arguments=spec)
    assert "error" in legacy(action="create",arguments=spec)
    task = paired(action="create",arguments=spec)
    assert task.get("id"), task
    assert paired(action="create",arguments=spec)["id"]==task["id"]
    assert "error" in paired(action="create",arguments=dict(spec,request_id=str(uuid4())))
