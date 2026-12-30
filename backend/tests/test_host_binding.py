"""Exercise real campaign ownership and original pins, with no model credentials."""
from uuid import uuid4

import pytest

from backend.auth import CurrentUser
from backend.routers import table_host
from backend.tests.test_preparation import prep as prep, uid
from backend.tests.test_stage import link, put, LIB


@pytest.mark.sqlite_only
def test_bridge_rechecks_the_pinned_campaign_and_branch(prep, monkeypatch):
    p = prep
    primary, other, mid, branch = p.new(), p.new(), uid(), uid()
    cid, second = primary.split("/")[-2], other.split("/")[-2]
    put(p, mid, dict(title="港口", system="coc", entries=[
        dict(id=uid(), name="钟楼", kind="场景", text="保密内容", secret=True)]))
    link(p, primary, mid)
    account = CurrentUser(p.actor["actor"], "host", "admin")
    saved = dict(title="第一夜", moduleId=mid, mode="solo",
                 state=dict(scene="钟楼", actors=[dict(id="pc", stats={"聆听": 50})]),
                 turns=[dict(role="user", text="在这里"), dict(role="user", text="私人记录", note=True)])

    def store():
        revision = p.client.get(LIB, headers=p.h).json()["revision"]
        answer = p.client.put(LIB, headers=p.h, json=dict(
            kind="sessions", id=branch, value=saved, revision=revision))
        assert answer.is_success
        return revision + 1

    revision = store()
    assert table_host.available_branches(account, cid) == [dict(branch=branch, title="第一夜")]
    assert table_host.available_branches(account, second) == []
    with pytest.raises(table_host.HTTPException):
        table_host.available_branches(CurrentUser(uid(), "other", "admin"), cid)
    # The API route is reached with the actual signed-in fixture account.
    path = "/api/table/host"
    assert p.client.get(path, headers=p.h).status_code == 403
    original = table_host.local_admin

    def desktop(request, user):
        request.scope["arkham.local"] = True
        original(request, user)
    monkeypatch.setattr(table_host, "local_admin", desktop)
    token = str(uuid4())

    def send(action, campaign=cid, **extra):
        return p.client.post(path, headers=p.h, json=dict(action=action, campaign=campaign,
                                                       branch=branch, revision=revision, token=token, **extra))

    assert send("start", second).status_code == 409
    reply = send("start")
    assert reply.is_success, reply.text
    try:
        saved["hostCampaign"] = reply.json()["campaign"]
        revision = store()
        assert saved["hostCampaign"]["id"] == cid
        panel = p.client.get(path, headers=p.h, params={"campaign": cid})
        assert panel.json()["active"][0]["grant"] == reply.json()["grant"]
        assert token not in panel.text and "保密内容" not in panel.text
        link(p, other, mid)
        assert table_host.available_branches(account, second) == []
        assert p.client.get(other + "/episodes", headers=p.h).json()["branches"] == []
        lines = p.client.get(primary + "/episodes", headers=p.h).json()["branches"][0]["lines"]
        assert [r["text"] for r in lines] == ["在这里"]
        old = saved["hostCampaign"]["revision"]
        p.play(primary, "start")
        assert send("turn").status_code == 409
        check = send("inspect").json()
        assert check["campaign"]["revision"] > old and check["status"] == "idle"
        assert send("start", campaign_revision=old).status_code == 409
        assert send("start", campaign_revision=check["campaign"]["revision"]).is_success
        assert p.client.get(LIB, headers=p.h).json()["sessions"][0]["hostCampaign"]["revision"] == old
        link(p, primary, mid, detach=True)
        assert send("turn").status_code == 409
        assert (account.id, branch) not in table_host.seats
    finally:
        send("stop")
