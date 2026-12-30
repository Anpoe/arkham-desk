"""Stale browser, stale session, replay and recovery with synthetic personal campaigns."""
from backend.tests.test_preparation import prep as prep


def test_personal_panel_preconditions(prep):
    p = prep
    c = p.new()
    sid = p.play(c, "start")
    url = c.removesuffix("/hosting") + "/gm-screen"
    initial = p.client.post(url + "/panels", headers=p.h, json={
        "kind": "initiative", "config": {"resets": "session"}
    }).json()
    path = url + "/panels/" + initial["id"]

    def current():
        return p.client.get(url, headers=p.h).json()["panels"][0]

    def save(row, hp):
        return p.client.patch(path, headers=p.h, json={
            "expected": row["version"], "state": {"round": 4, "entries": [
                {"name": "Spy", "hp": hp, "temp_hp": 4}], "paused": True}
        })

    def reset(row):
        return p.client.post(url + "/reset", headers=p.h, json={
            "scope": "session", "expected": {row["id"]: row["version"]}
        })

    a = save(initial, 27).json()
    b = save(a, 26).json()
    assert save(a, 27).status_code == 409
    assert current() == b and b["state"]["entries"][0]["temp_hp"] == 4
    p.play(c, "end", session_id=sid)
    p.play(c, "start")
    assert reset(b).status_code == 409
    assert save(b, 22).status_code == 409
    assert current()["state"] == b["state"]
    fresh = save(current(), 9).json()
    assert reset(b).status_code == 409 and current() == fresh
    assert reset(fresh).status_code == 200
    assert not current()["state"]["entries"]
    new = save(current(), 6).json()
    assert reset(fresh).status_code == 409 and current() == new
    assert p.client.post(url + "/reset", headers=p.h, json={"scope":"session"}).status_code == 409
