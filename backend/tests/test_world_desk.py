from copy import deepcopy

from backend.services.host_world import World
from backend.services.world_memory import current
from backend.tests.test_table_data import client as client, save


def fact(slot, value, **extra):
    return dict(
        dict(
            kind="地点", subject="北区仓库", slot=slot, value=value, view="事实", basis="现场勘查"
        ),
        **extra,
    )


def test_memory():
    state = {}
    w = World(state, {}, {"clues": []}, 1, "")
    for slot, value in [("建筑", "部分烧毁"), ("封锁", "已封锁"), ("封锁", "已解除")]:
        w.act("record_world", **fact(slot, value))
    assert [r["value"] for r in current(state["memories"])] == ["部分烧毁", "已解除"]
    assert "error" in w.act("record_world", **fact("建筑", "完好"))
    for view, slot, value in [
        ("事实", "首领", "神父"),
        ("判断", "首领", "镇长"),
        ("经历", "来访", "调查员冒充警察"),
        ("关系", "调查员", "感激救女之恩，仍有戒心"),
    ]:
        w.act("record_world", **fact(slot, value, kind="人物", subject="医生", view=view))
    assert "神父" not in str(w.act("npc_view", subject="医生"))
    assert "镇长" in str(w.act("npc_view", subject="医生"))
    assert not w.act("npc_view", subject="警长")["perspective"]
    w.act(
        "record_world",
        **fact("调查员", "使用假身份", kind="人物", subject="警长", view="已知", sender="医生"),
    )
    assert w.act("npc_view", subject="警长")["perspective"][0]["sender"] == "医生"


def setup_game(client):
    assert save(client, 0, "modules", "m", dict(system="coc", title="雾港", entries=[])).is_success
    game = dict(
        moduleId="m", hostManual=True, state=dict(scene="仓库", actors=[dict(id="pc")]), turns=[]
    )
    assert save(client, 1, "sessions", "s", game).is_success
    return client.post("/table/world", json=dict(branch="s", revision=2)).json()["generation"]


def test_manual_checkpoint(client):
    generation = setup_game(client)

    def change(rev, args):
        return client.post(
            "/table/world",
            json=dict(
                branch="s", revision=rev, generation=generation, action="record_world", args=args
            ),
        )

    assert change(2, fact("封锁", "已解除", public=True)).is_success
    prior = client.get("/table/library").json()["sessions"][0]
    assert change(3, fact("建筑", "部分烧毁")).is_success
    assert change(3, fact("建筑", "完好")).status_code == 409
    assert "部分烧毁" not in client.get("/table/library").text
    fork = deepcopy(prior)
    fork.update(parentId="s", branchAt=2)
    assert save(client, 4, "sessions", "fork", fork).is_success

    def rows(branch, rev):
        return client.post("/table/world", json=dict(branch=branch, revision=rev)).json()["rows"]

    assert len(rows("fork", 5)) == 1 and len(rows("s", 5)) == 2
    game = next(g for g in client.get("/table/library").json()["sessions"] if g["id"] == "s")
    game.update(hostManual=False)
    assert save(client, 5, "sessions", "s", game).is_success
    assert len(rows("s", 6)) == 1
    assert change(6, fact("建筑", "完好")).status_code == 403
    assert save(client, 6, "sessions", "s", prior).is_success
    assert len(rows("s", 7)) == 1
