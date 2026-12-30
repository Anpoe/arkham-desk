from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_stage import link, put, LIB


def test_excerpts(prep, player_headers):
    p = prep
    c, other, module, a, b = p.new(), p.new(), uid(), uid(), uid()
    put(p, module, {"title": "Port", "entries": []})
    link(p, c, module)
    sid = p.play(c, "start")
    uri = c + "/episodes"

    def read():
        r = p.client.get(uri, headers=p.h)
        assert r.is_success, r.text
        return r.json()

    def save(key, value):
        v = p.client.get(LIB, headers=p.h).json()
        assert p.client.put(LIB, headers=p.h, json=dict(
            kind="sessions", id=key, value=value, revision=v["revision"])).is_success

    def line(text):
        return dict(role="assistant", text=text)

    def post(body):
        return p.client.post(uri, headers=p.h, json=body)

    common = [line("雨停了"), line("门响了")]
    original = dict(moduleId=module, title="海边", turns=[
        *common, line("船离港"), dict(line("secret"), privateTo="visitor")
    ])
    save(a, original)
    save(b, dict(moduleId=module, title="海边", parentId=a, branchAt=3,
                 turns=[*common, line("船沉没")]))
    view = read()
    assert not view["history"] and "secret" not in str(view)
    assert p.client.get(other + "/episodes", headers=p.h).json()["branches"] == []
    assert p.client.get(uri, headers=player_headers).status_code == 403
    selected = next(x for x in view["branches"] if x["id"] == a)
    body = dict(**p.actor, revision=view["revision"], session=sid, request_id=uid(),
                branch=a, version=selected["version"], first=1, last=3)
    assert post(dict(body, session=uid())).status_code == 409
    first = post(body)
    assert first.is_success and first.json() == post(body).json()
    assert post(dict(body, last=2)).status_code == 409
    check = read()
    assert [l["adopted"] for l in next(x for x in check["branches"] if x["id"] == b)["lines"]] == [True, True, False]
    play = p.client.get(c, headers=p.h).json()
    assert [r["body"] for r in play["records"]] == ["雨停了\n\n门响了\n\n船离港"]
    assert check["history"][0]["available"]
    save(a, dict(original, turns=[*common, line("船返航")]))
    assert not read()["history"][0]["available"]
    assert post(dict(body, revision=check["revision"], request_id=uid())).status_code == 409
    save(a, None)
    assert not read()["history"][0]["available"]
    assert post(body).json() == first.json()
    assert p.client.get(c, headers=p.h).json()["records"] == play["records"]


def test_review_individual_lines(prep):
    p = prep
    c, mid, branch = p.new(), uid(), uid()
    put(p, mid, {"title": "Port", "entries": []})
    link(p, c, mid)
    sid = p.play(c, "start")
    original = dict(moduleId=mid, title="夜巡", turns=[
        dict(role="user", text="站住"), dict(role="assistant", text="传闻"),
        dict(role="assistant", text="幕后", privateTo="player"),
        dict(role="system", text="HP -1"), dict(role="assistant", text="门开了")])
    rev = p.client.get(LIB, headers=p.h).json()["revision"]
    assert p.client.put(LIB, headers=p.h, json=dict(
        kind="sessions", id=branch, value=original, revision=rev)).is_success
    uri = c + "/episodes"
    view = p.client.get(uri, headers=p.h).json()
    body = dict(**p.actor, revision=view["revision"], session=sid, request_id=uid(),
                branch=branch, version=view["branches"][0]["version"], first=1, last=5)

    def submit(indexes):
        return p.client.post(uri, headers=p.h, json=dict(body, indexes=indexes))

    for bad in ([1, 3], [4], [5, 1], [1, 1], [6]):
        assert submit(bad).status_code == 409
    saved = submit([1, 5])
    assert saved.is_success and submit([1, 5]).json() == saved.json()
    assert submit([2]).status_code == 409
    after = p.client.get(uri, headers=p.h).json()
    assert [row["adopted"] for row in after["branches"][0]["lines"]] == [True, False, True]
    assert after["branches"][0]["version"] == body["version"]
    assert [r["body"] for r in p.client.get(c, headers=p.h).json()["records"]] == ["站住\n\n门开了"]
