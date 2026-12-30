from concurrent.futures import ThreadPoolExecutor
import json

from backend.tests.test_table_host import client as client, game as game


def test_mcp_host(game):
    client, post, event, data = game
    pair = client.post("/table/host/pair", json={"branch": "s"}).json()
    path = "/api/table/host/mcp"
    headers = {"Authorization": "Bearer " + pair["token"], "Accept": "application/json, text/event-stream"}
    assert client.post(path, headers=dict(headers, origin="http://untrusted")).status_code == 403

    def rpc(method, **params):
        response = client.post(path, headers=headers, json=dict(jsonrpc="2.0", id=1, method=method, params=params))
        assert response.status_code == 200, response.text
        return response.json()["result"]

    def call(tool_name, **arguments):
        result = rpc("tools/call", name="arkham_" + tool_name, arguments=arguments)
        return json.loads(result["content"][0]["text"])

    assert client.post(path).status_code == 401
    assert rpc("initialize", protocolVersion="2025-06-18", capabilities={},
               clientInfo=dict(name="third-party", version="1"))["serverInfo"]["name"] == "arkham-dm"
    assert len(rpc("tools/list")["tools"]) == 3
    assert call("wait", seconds=0) == {"status": "waiting"}
    wrong = client.post("/table/host/pair", json={"branch": "x"}).json()
    assert post("start", mcp_pair=wrong["id"]).status_code == 409
    assert post("start", mcp_pair=pair["id"]).is_success
    with ThreadPoolExecutor(1) as pool:
        try:
            event("贴门听")
            turn = pool.submit(post, "turn")
            job = call("wait", seconds=3)
            assert job["tools"] and "private-note" not in str(job)
            from backend.routers import table_host
            from backend.services import host_mcp
            from backend.tests.test_host_oracle import FACT
            complete = call("wait", seconds=0, turn=job["turn"], catalog="full")
            assert len(job["tools"]) < len(complete["tools"])
            offered = {t["name"]: t for t in complete["tools"]}
            assert set(job["available"]) == set(offered)
            assert offered == host_mcp.pairs[pair["id"]].seat.tools
            assert {*table_host.WORLD_TOOLS, "oracle", "draw_table"} <= offered.keys()
            assert "error" in call("table", action="world", arguments=dict(branch="s", revision=3))

            def act(name, request, **params):
                return call("action", turn=job["turn"], request=request, name=name, arguments=params)

            result = act("oracle", "door", **FACT)
            assert "roll" in result and act("oracle", "door", **FACT) == result
            assert "error" in act("oracle", "door", **dict(FACT, probability=90))
            assert act("oracle", "again", **dict(FACT, question="钟楼后面有入口吗？"))["reused"]
            saved = act("recall_world", "recall", keyword="钟楼")["current"][0]["oracle"]
            assert saved == {k: v for k, v in result.items() if k != "workflow"}
            assert result["workflow"]["remaining"] == 39
            note = dict(kind="人物", subject="守卫", view="判断", slot="动静", value="猫在门外",
                        basis="推测", sender="", public=False, correction="")
            assert act("record_world", "note", **note)["value"] == note["value"]
            assert act("npc_view", "view", subject="守卫")["perspective"][0]["value"] == note["value"]
            assert not act("npc_view", "other", subject="警长")["perspective"]
            args = dict(turn=job["turn"], request="1", name="request_check",
                        arguments=dict(skill="聆听", difficulty=2))
            result = call("action", **args)
            assert call("action", **args) == result
            assert result["workflow"]["mustStop"] and result["workflow"]["phase"] == "await_roll"
            assert act("oracle", "blocked", **FACT)["mustStop"]
            assert act("draw_table", "no_dice", index=1)["mustStop"]
            assert act("media_cue", "no_music", action="hide", ref="")["mustStop"]
            assert "error" not in act("npc_view", "safe", subject="守卫")
            frozen = call("wait", turn=job["turn"], catalog="full")
            assert "oracle" not in frozen["available"] and "npc_view" in frozen["available"]
            assert "error" in call("action", **dict(args, name="set_scene"))
            assert "error" in call("finish", turn=job["turn"], narration="请聆听")
            assert call("finish", turn=job["turn"], narration="请聆听", dialogue=[], memo="")["status"] == "submitted"
            first = turn.result(3).json()
            assert first["check"]["target"] == 50 and post("turn").json() == first
            assert "workflow" not in first["check"]
            assert call("wait", receipt=job["turn"])["status"] == "staged"
            event.accept(first)
            assert call("wait", receipt=job["turn"])["status"] == "saved"
            event("难度是多少", "query")
            turn = pool.submit(post, "turn")
            job = call("wait", seconds=3)
            assert not job["tools"] and "keeper" not in job["context"]
            assert not job["available"] and job["context"]["workflow"]["phase"] == "public"
            assert "error" in call("wait", tool="npc_view", turn=job["turn"])
            assert "猫在门外" not in str(job) and FACT["basis"] not in str(job)
            assert "error" in act("oracle", "forbidden", **FACT)
            assert "error" in call("action", **args)
            assert "error" in call("action", **dict(args, turn=job["turn"]))
            call("finish", turn=job["turn"], narration="困难")
            event.accept(turn.result(3).json())
            event("聆听 · 困难检定（技能 50） · D100 23 / 目标 25 · 困难成功", "roll")
            turn = pool.submit(post, "turn")
            job = call("wait", seconds=3)
            assert job["context"]["check"]["passed"]
            assert job["context"]["workflow"]["phase"] == "roll_result"
            assert "give_clue" in job["context"]["workflow"]["recommended"]
            scene = act("set_scene", "2", scene="门厅")
            for index in range(scene["workflow"]["remaining"]):
                last = act("npc_view", f"read-{index}", subject="守卫")
            assert last["workflow"]["phase"] == "limit" and last["workflow"]["remaining"] == 0
            exhausted = call("wait", turn=job["turn"], catalog="full")
            assert exhausted["context"]["workflow"]["mustStop"] and exhausted["remaining"] == 0
            assert not exhausted["available"] and not exhausted["tools"]
            assert "error" in call("wait", turn=job["turn"], tool="npc_view")
            assert "error" in act("set_scene", "too-late", scene="屋外")
            assert act("set_scene", "2", scene="门厅") == scene
            call("finish", turn=job["turn"], narration="门开了", dialogue=[], memo="")
            assert turn.result(3).json()["scene"] == "门厅"
        finally:
            post("stop")
    assert client.post(path, headers=headers).status_code == 401
    assert post("start", mcp_pair=pair["id"]).status_code == 409


def test_client_transports(game, monkeypatch):
    import asyncio
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from pathlib import Path
    import sys
    import threading
    import subprocess

    import httpx2
    from mcp import ClientSession
    from mcp.client.stdio import StdioServerParameters, stdio_client
    from mcp.client.streamable_http import streamable_http_client

    client, post, event, data = game
    pair = client.post("/table/host/pair", json={"branch": "s"}).json()

    popen = subprocess.Popen.__init__

    def hidden(self, *args, **kwargs):
        kwargs["creationflags"] = kwargs.get("creationflags", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
        popen(self, *args, **kwargs)

    monkeypatch.setattr(subprocess.Popen, "__init__", hidden)

    class Loopback(BaseHTTPRequestHandler):
        def do_POST(self):
            assert self.path == "/api/table/host/mcp"
            response = client.post(self.path, headers=dict(self.headers),
                                   content=self.rfile.read(int(self.headers["content-length"])))
            self.send_response(response.status_code)
            self.send_header("Content-Type", response.headers.get("content-type", "application/json"))
            self.end_headers()
            self.wfile.write(response.content)

    async def check(transport):
        async with transport as streams, ClientSession(*streams) as session:
            await session.initialize()
            assert len((await session.list_tools()).tools) == 3
            result = await session.call_tool("arkham_wait", {"seconds": 0})
            assert json.loads(result.content[0].text) == {"status": "waiting"}

    async def run(port):
        url = f"http://127.0.0.1:{port}/api/table/host/mcp"
        async with httpx2.AsyncClient(headers={"Authorization": "Bearer " + pair["token"]},
                                      trust_env=False, timeout=30) as http:
            await check(streamable_http_client(url, http_client=http))
        entry = Path(__file__).resolve().parents[2] / "desktop/host_mcp.py"
        await check(stdio_client(StdioServerParameters(command=sys.executable,
            args=["-I", "-B", str(entry)], env={"ARKHAM_MCP_TOKEN": pair["token"], "ARKHAM_MCP_PORT": str(port)})))

    with ThreadingHTTPServer(("127.0.0.1", 0), Loopback) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            asyncio.run(run(server.server_port))
        finally:
            server.shutdown()
            thread.join()


def paired_host(client, post):
    pair = client.post("/table/host/pair", json={"branch": "s"}).json()
    headers = {"Authorization": "Bearer " + pair["token"], "Accept": "application/json, text/event-stream"}

    def call(tool, **args):
        r = client.post("/api/table/host/mcp", headers=headers, json=dict(
            jsonrpc="2.0", id=1, method="tools/call", params=dict(name="arkham_" + tool, arguments=args)))
        return json.loads(r.json()["result"]["content"][0]["text"])

    assert post("start", mcp_pair=pair["id"]).is_success
    return call


def test_mcp_expires_only_unconfirmed_proposals(game, monkeypatch):
    from contextlib import asynccontextmanager
    from backend.routers import table_host
    from backend.tests.test_companions import Church

    @asynccontextmanager
    async def companion(*args):
        class Model:
            async def turn(self, payload, *, output_schema):
                return json.dumps(dict(gesture="", speech="要我引见吗？", intent="去找证人。", relation=""))

        yield Model()

    monkeypatch.setattr(table_host, "open_host", companion)
    c = Church(game, n=2)
    c.post("stop")
    call = paired_host(c.client, c.post)
    with ThreadPoolExecutor(1) as pool:
        try:
            first = pool.submit(c.send, "你觉得呢？", mention="person0")
            opening = call("wait", seconds=3)
            turn = opening["turn"]
            assert opening["context"]["voices"][0]["companion"]["intent"] == "去找证人。"
            assert not opening["context"]["team"][0].get("task")
            plan = dict(ref="ally2", phase="声明", task="放哨", place="", minutes=0, radio="")
            declared = call("action", turn=turn, request="guard", name="companion_plan", arguments=plan)
            assert declared["phase"] == "声明"
            call("finish", turn=turn, narration="证人坐在桌旁。", dialogue=[], memo="")
            changes = {row["actorId"]: row["task"] for row in first.result(4)["teamChanges"]}
            assert changes == {"person0": "建议 · 去找证人。", "person1": "声明 · 放哨"}
            for actor in c.actors[1:]:
                actor["task"] = changes[actor["id"]]

            second = pool.submit(c.send, "我坐下来询问证人。")
            job = call("wait", seconds=3)
            speaker, guard = job["context"]["team"]
            assert not speaker.get("task") and speaker.get("phase") != "建议"
            assert guard["task"] == "放哨" and guard["phase"] == "声明"
            call("finish", turn=job["turn"], narration="证人点头。", dialogue=[], memo="")
            assert {row["actorId"]: row["task"] for row in second.result(4)["teamChanges"]} == {"person0": ""}
        finally:
            c.post("stop")


def test_mcp_streams_public_piece_positions(game):
    from time import sleep
    from backend.tests.test_table_data import save
    client,post,event,data=game
    plan=dict(id="board",name="测试",ready=True,kind="explore",media=["map:floor"],publicMap="map:floor",
              trigger="进门",units=[dict(side="玩家",x=20,y=30),dict(side="敌方",x=50,y=87,hidden=True)])
    module=dict(title="雾港",system="coc",entries=[dict(id="a",kind="场景",name="钟楼",text="大门")],
                resources=[dict(kind="map",id="floor")],scenePlans=[plan])
    assert save(client,2,"modules","m",module).is_success
    data["revision"]=3
    call = paired_host(client, post)
    with ThreadPoolExecutor(1) as pool:
        try:
            event("进去")
            response=pool.submit(client.post,"/table/host",json=dict(data,action="turn"),
                                 headers={"Accept":"application/x-ndjson"})
            job=call("wait",seconds=3)
            turn=job["turn"]
            assert call("action",turn=turn,request="a",name="show_deployment",arguments=dict(plan="board"))["queued"]
            assert call("action",turn=turn,request="b",name="move_piece",arguments=dict(slot=1,x=38,y=12))["updated"]
            sleep(.45)
            call("finish",turn=turn,narration="门开了",dialogue=[],memo="")
            frames=[json.loads(s) for s in response.result(4).text.splitlines()]
            assert any(f.get("deployment",{}).get("units",[{}])[0].get("x")==38 for f in frames),frames
            final=frames[-1]["reply"]
            assert len(final["deployment"]["units"])==1 and "敌方" not in str(frames)
            event.accept(final)
            event("移动",pieceAction=dict(branch="s",kind="move",revision=final["deployment"]["revision"],x=48,y=62))
            response=pool.submit(post,"turn")
            turn=call("wait",seconds=3)["turn"]
            board=call("action",turn=turn,request="c",name="deployment_status",arguments={})
            assert board["slots"][0]["x"]==48 and len(board["slots"])==2
            assert "error" in call("action",turn=turn,request="again",name="move_piece",arguments=dict(slot=1,x=70,y=60))
            call("action",turn=turn,request="d",name="set_scene",arguments=dict(scene="街道"))
            call("finish",turn=turn,narration="街上无人",dialogue=[],memo="")
            assert response.result(4).json().get("deployment") is None
        finally:
            post("stop")
