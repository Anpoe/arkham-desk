import time
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
import pytest

from backend.routers import table_prep as prep, prep_worker, table_host
from backend.services import prep_book as book, prep_launch
from backend.tests.test_table_data import save
from backend.tests.test_table_host import client as client, game as game

URL = "/table/prep-tasks"
TEXT = "【第1页】\n钟楼，听见脚步。也可查值班簿。\n【第2页】\n读值班簿。钟声响起。离开。"
ACTOR = dict(
    id="pc", name="安娜", link={"id": "c"}, stats={"聆听": 50, "敏捷": 60, "HP": 10}, items=[]
)


def chapter(text):
    def n(kind, name, quote, **kw):
        return book.Note(kind=kind, name=name, text="幕后秘密", quote=quote, **kw)

    if "钟楼" in text:
        notes = [
            n("场景", "钟楼", "钟楼"),
            n(
                "线索",
                "目击者",
                "听见脚步",
                skill="聆听",
                trigger="聆听成功",
                failure="没听清",
                alternate="查簿",
                alternate_quote="也可查值班簿",
            ),
            n("怪物", "守卫", "脚步", hp=5, dex=20),
        ]
    else:
        notes = [
            n("事件", "敲钟", "钟声响起", after=30, trigger="半小时", cancel="止钟", repeat="一次"),
            n("结局", "离开", "离开"),
        ]
    return book.Chapter(rules="CoC 7", notes=notes, minutes=60)


def wait(c, url):
    for _ in range(150):
        job = c.get(url).json()
        if job["state"] not in ("active", "running", "assembling"):
            return job
        time.sleep(0.03)
    raise AssertionError(job)


@pytest.fixture
def pipeline(game, monkeypatch):
    c = game[0]
    c.app.include_router(prep.router)
    c.app.include_router(prep.mcp_router)
    monkeypatch.setattr(prep, "grants", {})
    calls = []

    async def ask(req, prompt, data, schema, **kw):
        calls.append(data["source"])
        return chapter(data["source"])

    monkeypatch.setattr(prep_worker.table, "ask", ask)
    monkeypatch.setattr(prep_worker, "provider", lambda: ({"service": "test"}, {"model": "test"}))
    monkeypatch.setattr(prep_launch, "cards", lambda *args: ["v1"])

    def create(text=TEXT, revision=2, **extra):
        assert save(
            c,
            revision,
            "modules",
            "src",
            dict(title="雾港", system="coc", entries=[], documents=[dict(id="d", text=text)]),
        ).is_success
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
                revision=revision + 1,
            )
            | extra,
        )
        assert response.is_success, response.text
        url = URL + "/" + response.json()["id"]
        return url, wait(c, url)

    return c, calls, create


def test_auto_to_host(pipeline):
    c, calls, create = pipeline
    url, task = create()
    assert task["state"] == "completed", task
    assert len(calls) == 2 and task["card"]["minutes"] == 120
    assert "幕后秘密" not in c.post(URL + "/overview").text
    team = dict(version=task["version"], members=[dict(actor=ACTOR, updated=None)])
    preview = c.post(url + "/launch", json=team).json()
    assert preview["checks"] == 3 and not preview["blockers"], preview
    team.update(confirmation=preview["confirmation"])
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: c.post(url + "/launch", json=team).json(), range(2)))
    assert results[0] == results[1]
    branch = results[0]["branch"]
    data = c.get("/table/library").json()
    assert data["revision"] == 4 and "幕后秘密" not in str(data)
    game = next(s for s in data["sessions"] if s["id"] == branch)
    assert not game["turns"] and not game["state"]["known"] and game["state"]["time"] == ""
    user = prep.CurrentUser("one", "one", "admin")
    _, _, module = table_host.snapshot(
        user, table_host.Command(branch=branch, action="start", token=uuid4(), revision=4)
    )
    assert "幕后秘密" in str(module["entries"])
    assert list(module["prepInitial"]["world"]["records"].values())[0]["status"] == "scheduled"
    assert "combat" not in module["prepInitial"]


def test_page_reuse_and_drift(pipeline):
    c, calls, create = pipeline
    url, task = create()
    assert create(revision=3)[1]["used"] == 0
    assert create(TEXT.replace("离开。", "离开！"), 4)[1]["reused"] == 1
    assert len(calls) == 3
    team = dict(version=task["version"], members=[dict(actor=ACTOR, updated=None)])
    assert c.post(url + "/launch", json=team).status_code == 409


def test_source_and_graph():
    for text in ["【第1页】\n原文\n【第3页】\n末页", "【第1页】\n\n【第2页】\n结束"]:
        with pytest.raises(prep.HTTPException):
            book.segments(dict(text=text))
    section = chapter(TEXT)
    with pytest.raises(ValueError):
        book.verify(section, "不存在", "coc")
    section.notes[1].mandatory = True
    section.notes[1].alternate = ""
    seg = dict(start=0, stop=len(TEXT), page=1)
    ending = chapter("离开")
    ending.notes[0].requires = ["敲钟"]
    compiled = book.assemble(
        "coc", [(seg, section), (seg, ending)], [dict(name="钟楼", text="人工稿", kind="场景")]
    )
    assert compiled["conflicts"]
    assert "事件存在循环依赖" in compiled["card"]["blockers"]
    trial = book.trial(compiled, [dict(ACTOR, stats={"HP": 8})])
    assert "缺少必需技能且无替代路线" in trial["blockers"]


def test_two_clients_prepare_and_recover(pipeline):
    from backend.tests.test_prep_tasks import call

    c, calls, create = pipeline
    url, job = create(automatic=False, structured=True)
    assert job["state"] == "waiting"

    def pair():
        response = c.post(url + "/pair", json={"service": "test"}).json()
        return {
            "Authorization": "Bearer " + response["token"],
            "Accept": "application/json, text/event-stream",
        }

    headers = pair()
    for i in range(2):
        status = call(c, headers, "status")
        rid = str(uuid4())
        part = call(c, headers, "continue", request_id=rid, offset=status["offset"])
        assert "schema" in part
        assert "error" in call(c, headers, "submit", request_id=rid, draft="{}")
        status = call(
            c, headers, "submit", request_id=rid, draft=chapter(part["source"]).model_dump_json()
        )
        if not i:
            headers = pair()
            assert call(c, headers, "receipt", request_id=rid)["outcome"] == "submitted"
    assert not calls and status["state"] == "completed" and status["card"]["minutes"] == 120
    assert create(automatic=False, structured=True, revision=3)[1]["reused"] == 2


def test_media_and_branch_rewards():
    from backend.services import prep_media, prep_progress, host_media

    source = dict(
        entries=[dict(id="s", kind="场景", secret=False, name="门厅")],
        assets=[
            dict(
                id="pic",
                digest="a" * 64,
                entryId="s",
                kind="map",
                title="秘密",
                public=True,
                thumb="秘密",
            ),
            dict(id="p2", entryId="s", kind="gallery", public=False),
        ],
        resources=[
            dict(id="track", kind="audio", public=True, title="秘密"),
            dict(id="x", kind="audio"),
        ],
    )
    public = prep_media.collect(source)
    assert "秘密" not in str(public)
    assert not host_media.catalog(public, dict(scene="序章"), False)
    assert len(host_media.catalog(public, dict(scene="门厅"), True)) == 2
    module = dict(prepRewards=["钥匙"])
    state = {}
    assert prep_progress.grant(state, module, "钥匙", lambda: {"ok": True})["ok"]
    assert "error" in prep_progress.grant(state, module, "钥匙", lambda: {"ok": True})
    assert prep_progress.grant({}, module, "钥匙", lambda: {"ok": True})["ok"]


def test_dnd_party_and_high_dc():
    ch = chapter(TEXT)
    ch.rules = "D&D 5e"
    clue = ch.notes[1]
    clue.skill = "感知"
    clue.difficulty = 15
    clue.mandatory = True
    clue.alternate = ""
    seg = dict(start=0, stop=len(TEXT), page=1)
    module = book.assemble("dnd", [(seg, ch), (seg, chapter("离开"))], [])
    actors = [dict(ACTOR, stats={"HP": 10}), dict(ACTOR, id="ally", stats={"感知": 16, "HP": 10})]
    trial = book.trial(module, actors)
    assert not trial["blockers"]
    passed, failed = trial["tests"][0]["outcomes"]
    assert passed["passed"] and not failed["passed"] and not failed["discovered"]
    assert book.trial(module, actors[:1])["blockers"]
    module["entries"][1]["detail"]["difficulty"] = 40
    assert book.trial(module, actors)["blockers"]


def test_approved_http_and_paused_worker(game, monkeypatch):
    from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
    from threading import Thread, Event
    import json

    c = game[0]
    c.app.include_router(prep.router)
    received = Event()
    release = Event()
    calls = []

    class LocalModel(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            source = json.loads(body["messages"][1]["content"])["source"]
            calls.append(source)
            received.set()
            release.wait(5)
            result = chapter(source).model_dump_json()
            payload = json.dumps(dict(choices=[dict(message=dict(content=result))])).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(payload)

    texts = ["钟楼，听见脚步。也可查值班簿。", "读值班簿。钟声响起。离开。", "禁止发送的第三份原文"]
    module = dict(
        title="未整理原文",
        system="coc",
        entries=[],
        source=texts[0],
        documents=[dict(id=str(i), text=t) for i, t in enumerate(texts) if i],
    )
    assert save(c, 2, "modules", "src", module).is_success
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalModel) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            config = dict(
                mode="custom",
                baseUrl=f"http://127.0.0.1:{server.server_port}",
                model="fixture",
                apiKey="",
            )
            monkeypatch.setattr(prep_worker.table, "read_model", lambda scope: config)
            service = c.post(URL + "/provider").json()["service"]
            spec = dict(
                request_id=str(uuid4()),
                automatic=True,
                service=service,
                module="src",
                document="@source",
                extra_documents=["1"],
                minutes=1,
                max_requests=2,
                revision=3,
            )
            task = c.post(URL, json=spec).json()
            url = URL + "/" + task["id"]
            assert received.wait(4)
            assert c.post(url + "/pause").json()["state"] == "paused"
            release.set()
            for _ in range(100):
                if task["id"] not in prep_worker.workers:
                    break
                time.sleep(0.02)
            assert c.get(url).json()["offset"] == len(texts[0])
            assert calls == texts[:1]
            assert c.post(url + "/resume").is_success
            assert wait(c, url)["state"] == "completed"
            assert calls == texts[:2]
            assert c.post(URL, json=spec).json()["used"] == 2
        finally:
            release.set()
            server.shutdown()
            thread.join(2)
