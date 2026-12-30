import os

import pytest

from backend.services import host_media
from backend.tests.test_table_host import client as client, game as game, save


def test_catalog_limits_and_hidden_content():
    public = dict(kind="场景", id="a", name="庭院")
    image = dict(kind="map", id="map1", title="可见", public=True, entryId="a")
    module = dict(entries=[public, dict(public, id="b", secret=True)],
                  assets=[image, dict(image, public=False), dict(image, entryId="b"),
                          dict(image, id="../x"), dict(image, id="draft-3")],
                  resources=[dict(kind="audio", id="sound1", title="风声")])
    assert not host_media.catalog(module, {"scene": "庭"}, False)
    items = host_media.catalog(module, {"scene": "庭院"}, False)
    assert items == {"image1": image}
    reply = {}
    for action, ref in [("show", "https://invalid"), ("play", "audio1"), ("hide", "image1"), ("play", "image1")]:
        assert "error" in host_media.cue(items, reply, action, ref)
    assert not reply
    items = host_media.catalog(module, {"scene": "庭院"}, True)
    assert host_media.cue(items, reply, "play", "audio1")["queued"]
    assert "error" in host_media.cue(items, reply, "play", "audio1")
    assert host_media.cue(items, reply, "show", "image1")["queued"]
    assert reply == {"media": {"audio": "sound1", "image": "map1"}}
    stop = {}
    host_media.cue(items, stop, "stop", "")
    host_media.cue(items, stop, "hide", "")
    assert stop["media"] == {"audio": None, "image": None}


def test_ambiguous_scene_cannot_expose_unvisited_map():
    scene = dict(kind="场景", id="a", name="庭院")
    image = dict(kind="map", id="map1", public=True, entryId="a")
    module = dict(entries=[scene, dict(scene, id="b")],
                  assets=[image, dict(image, id="map2", entryId="b")])
    state = dict(scene="庭院")
    assert not host_media.catalog(module, state, False)
    state["known"] = [scene]
    assert host_media.catalog(module, state, False) == {"image1": image}
    module["entries"].append(dict(scene, secret=True))
    assert not host_media.catalog(module, state, False)


@pytest.mark.skipif(os.getenv("ARKHAM_HOST_LIVE") != "1", reason="uses local Codex login")
def test_live_catalog(game):
    client, post, event, data = game
    module = dict(title="雾港", system="coc", entries=[dict(
        id="clock", kind="场景", name="钟楼", text="雨夜，钟楼的窗户里透出灯光。")],
        assets=[dict(id="art", kind="map", entryId="clock", public=True, title="钟楼外观")],
        resources=[dict(id="rain", kind="audio", title="雨夜环境音")])
    assert save(client, 2, "modules", "m", module).is_success
    data["revision"] = 3
    assert post("start", allow_audio=True).is_success
    event("我在钟楼外避雨。这一幕请展示钟楼外观并播放模组里的雨夜环境音。")
    reply = post("turn")
    assert reply.is_success and reply.json().get("media") == {"image": "art", "audio": "rain"}
    assert post("stop").is_success
    assert post("start").is_success
    assert post("replay").json()["media"] == {"image": "art"}
