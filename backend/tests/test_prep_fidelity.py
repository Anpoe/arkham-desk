import asyncio
from contextlib import closing
from copy import deepcopy
from uuid import uuid4

import pytest
from fastapi import HTTPException
from backend.services import prep_fidelity as f, desk_protocol, desk_workspace, prep_direct
from backend.tests.test_prep_direct import _setup, _seed_module, _read_module


def document():
    return dict(
        id="one",
        system="dnd",
        title="小岛",
        bookId="b",
        entries=[],
        documents=[dict(id="b", bookId="b", text="待核对", selectedPages=[2, 3])],
        fidelity=f.manifest(8, {"2": "HP 5I. See Appendix C", "3": ""}),
    )


def test_reading_order_and_ocr(monkeypatch, tmp_path):
    connect, user = _setup(monkeypatch, tmp_path)
    m = document()
    _seed_module(connect, user.id, m)
    monkeypatch.setattr(
        f,
        "book",
        lambda u, book, ids: (8, {str(i): m["fidelity"]["raw"].get(str(i), "map") for i in ids}),
    )
    with pytest.raises(HTTPException, match="review_pages"):
        prep_direct.start(
            user, prep_direct.ParseStart(module="one", revision=1, request_id=uuid4(), mode="mcp")
        )
    pages = f.Pages(
        module="one",
        revision=1,
        ranges=[(2, 3)],
        pages=[
            f.Page(
                page=2,
                chapter="A",
                kind="正文",
                seen_image=True,
                corrections=[f.Correction(before="5I", after="51", reason="错字", evidence="左栏")],
                references=[f.Reference(anchor="Appendix C", target=7, kind="地图")],
            ),
            f.Page(page=3, chapter="A", kind="插画", seen_image=True),
        ],
    )
    f.classify(user, m, pages)
    assert "未解决引用" in str(list(f.pending(m)))
    f.classify(
        user,
        m,
        f.Pages(
            module="one",
            revision=1,
            pages=[f.Page(page=7, chapter="A", kind="地图", seen_image=True)],
        ),
    )
    assert not list(f.pending(m, False))
    assert len(list(f.pending(m))) == 2
    assert m["documents"][0]["text"] == "【第2页】\nHP 51. See Appendix C"
    assert m["documents"][0]["selectedPages"] == [2, 3, 7]
    assert m["fidelity"]["raw"]["2"] == "HP 5I. See Appendix C"
    assert f.inspect(m, 1, f.Inspect(module="one"))["next"] == "review_assets"


@pytest.mark.parametrize(
    "before,after,reason",
    [
        ("Dragon attacks", "龙向玩家发动了可怕的攻击", "错字"),
        ("HP 12", "HP 14", "双栏"),
        ("A", "【第9页】", "缺字"),
        ("", "invented", "扫描转录"),
    ],
)
def test_rewrite_rejected(before, after, reason):
    with pytest.raises(HTTPException):
        f.correct(
            "Dragon attacks HP 12 A",
            f.Correction(before=before, after=after, reason=reason, evidence="原图"),
        )


def module():
    m = dict(
        id="one",
        title="岛",
        system="dnd",
        source="【第2页】\nHP 51\n命中后→失去意识。\n经过桥梁\n蜘蛛攀爬：可以倒挂。",
        entries=[
            dict(id="a", name="山洞", page=2, text="山洞", kind="场景"),
            dict(id="b", name="终点", page=2, text="终点", kind="场景"),
            dict(id="c", name="蜘蛛", page=2, text="蜘蛛", kind="怪物", numbers="HP 15"),
        ],
    )
    f.freeze(m, [])
    return m


def test_fix_and_restore():
    m = module()
    before = deepcopy(m["entries"])
    b = f.Fix(
        module="one",
        revision=1,
        entry="c",
        field="numbers",
        page=2,
        quote="HP 51",
        before="HP 15",
        value="HP 51",
        reason="颠倒",
    )
    f.change(m, b)
    f.refresh(m)
    assert m["entries"][2]["numbers"] == "HP 51"
    assert m["fidelity"]["draft"][2]["numbers"] == "HP 15"
    f.restore(m)
    assert m["entries"][2]["numbers"] == before[2]["numbers"]
    with pytest.raises(HTTPException):
        f.restore(m)
    for k, v in (
        ("quote", "HP 88"),
        ("value", "HP 55"),
        ("page", 3),
        ("before", "HP"),
        ("entry", "b"),
    ):
        with pytest.raises(HTTPException):
            f.change(m, b.model_copy(update={k: v}))
    f.change(m, b)
    m["entries"][2]["text"] = "手动修改"
    with pytest.raises(HTTPException):
        f.restore(m)


def test_graph_disclosure_and_audit():
    m = module()
    b = f.Fix(
        module="one",
        revision=1,
        entry="a",
        field="branch",
        page=2,
        quote="经过桥梁",
        target="b",
        value="经过桥梁",
        reason="前往下一幕",
    )
    f.change(m, b)
    assert m["entries"][0]["branches"] == [dict(to="b", label="经过桥梁")]
    with pytest.raises(HTTPException):
        f.change(m, b)
    with pytest.raises(HTTPException):
        f.change(m, b.model_copy(update={"target": "c"}))
    gate = b.model_copy(
        update=dict(field="disclosure", quote="命中后→失去意识。", value="[直接]命中后→失去意识。")
    )
    f.change(m, gate)
    with pytest.raises(HTTPException):
        f.change(m, gate.model_copy(update=dict(value="[成功]DC 20→新情报")))
    assert m["entries"][0]["text"] == "山洞"
    m["entries"][0]["links"] = [dict(to="none", label="不存在")]
    assert any(i["level"] == "错误" for i in f.refresh(m))


def test_structured():
    e = dict(numbers="AC 16，HP 58（9d8+18）\n【特性】蜘蛛攀爬：倒挂\n【动作】爪击：2d6+3")
    block = f.structured(e, "dnd")
    assert [s["section"] for s in block["sections"]] == ["基本信息", "特性", "动作"]
    assert block["sections"][0]["fields"][1]["dice"] == ["9d8+18"]
    assert list(
        f.stat_issues(
            "AC 12\nHP 40", ["Armor Class 12\nHit Points 12\nArmor Class 16\nHit Points 40"], "dnd"
        )
    )
    assert list(f.stat_issues("力量16 (+1)", [], "dnd"))
    assert not list(f.stat_issues("STR 75", ["STR 75"], "coc"))


def test_dispatch_and_owner(monkeypatch, tmp_path):
    connect, user = _setup(monkeypatch, tmp_path)
    _seed_module(connect, user.id, module())

    def call(action, **kwargs):
        return asyncio.run(
            desk_workspace.preparation(
                user, desk_protocol.Preparation(action=action, arguments=kwargs)
            )
        )

    assert set(f.MODELS) <= set(call("schema"))
    assert call("review_check", module="one")["state"] == "存在待核对项"
    with pytest.raises(HTTPException):
        call(
            "review_fix",
            module="one",
            revision=99,
            entry="c",
            field="numbers",
            page=2,
            quote="HP 51",
            value="HP 51",
            reason="补全",
        )
    with pytest.raises(HTTPException):
        call("review_check", module="other")
    with pytest.raises(HTTPException):
        call("import_source", book_id="b", system="dnd", title="测试", revision=1, source="摘要")
    with pytest.raises(HTTPException):
        call(
            "review_assets",
            module="one",
            revision=1,
            visual_id="a",
            regions=[
                dict(page=2, title="地图", category="地图", evidence="原页", box=[0, 0, 1, 1])
            ],
        )
    assert _read_module(connect, user.id, "one")["entries"][2]["numbers"] == "HP 15"
    with closing(connect()) as db:
        copy = module()
        copy["fidelity"]["draft"] = []
        f.preserve(db, user, copy)
        assert copy["fidelity"]["draft"]


def test_existing_module_adopt_fix_and_revert(monkeypatch, tmp_path):
    connect, user = _setup(monkeypatch, tmp_path)
    m = module()
    m.pop("fidelity")
    _seed_module(connect, user.id, m)
    a = f.dispatch(user, f.Adopt(module="one", revision=1, confirm=True))
    assert a["revision"] == 2
    with pytest.raises(HTTPException):
        f.dispatch(user, f.Adopt(module="one", revision=2, confirm=True))
    b = f.Fix(
        module="one",
        revision=2,
        entry="c",
        field="numbers",
        page=2,
        quote="HP 51",
        before="HP 15",
        value="HP 51",
        reason="誊录",
    )
    assert f.dispatch(user, b)["revision"] == 3
    with pytest.raises(HTTPException):
        f.dispatch(user, b)
    f.dispatch(user, f.Restore(module="one", revision=3, confirm=True))
    saved = _read_module(connect, user.id, "one")
    assert saved["entries"][2]["numbers"] == "HP 15"
    assert len(saved["fidelity"]["history"]) == 2
    assert saved["fidelity"]["adopted"]


def test_private_crop_and_isolated_access(monkeypatch, tmp_path):
    import io
    from PIL import Image
    from backend.routers import table_data, table_media
    from backend.services import prep_visual
    from backend.auth import CurrentUser

    connect, user = _setup(monkeypatch, tmp_path)
    monkeypatch.setattr(table_data, "scope", lambda _: {"generation": "test"})
    monkeypatch.setattr(prep_visual, "verify_access", lambda u, s: None)
    m = document()
    m["fidelity"]["pages"]["3"] = dict(kind="地图", text="", references=[], image=True, reason="")
    _seed_module(connect, user.id, m)
    with closing(connect()) as db, db:
        prep_visual.schema(db)
        stream = io.BytesIO()
        Image.new("RGB", (100, 100), "blue").save(stream, "PNG")
        digest = prep_visual.blob(db, user.id, stream.getvalue())
        prep_visual.save(
            db,
            user.id,
            dict(
                id="source",
                module="one",
                book_id="b",
                generation="test",
                digest=digest,
                pages=[dict(page=3, digest=digest)],
            ),
        )
    b = f.Art(
        module="one",
        revision=1,
        visual_id="source",
        regions=[
            f.Picture(
                page=3,
                title="原图",
                category="地图",
                box=(0, 0, 0.5, 1),
                role="主持人",
                evidence="左侧",
            )
        ],
    )
    assert f.dispatch(user, b)["revision"] == 2
    item = _read_module(connect, user.id, "one")["assets"][0]
    assert not item["public"] and item["unlinked"] and item["kind"] == "map"
    assert Image.open(io.BytesIO(table_media.preview(item["id"], user).body)).size == (50, 100)
    with pytest.raises(HTTPException):
        table_media.preview(item["id"], CurrentUser("u2", "B", "admin", session_id="s2"))


def test_survey_geometry(tmp_path):
    import pymupdf
    from backend.visual_pdf import survey

    path = tmp_path / "test.pdf"
    with pymupdf.open() as doc:
        p = doc.new_page(width=400, height=600)
        p.insert_text((12, 30), "Left column first row.")
        p.insert_text((215, 30), "Right column second row.")
        doc.new_page()
        doc.save(path)
    assert set(survey(path, [1, 2])) == {1, 2}


def test_verification_cannot_mask_wrong_hp_or_change_prose():
    m = module()
    fix = f.Fix(
        module="one", revision=1, entry="c", field="verify", page=2, quote="HP 51", reason="已核"
    )
    f.change(m, fix)
    assert any("未匹配全部属性" in i["message"] for i in f.refresh(m))
    with pytest.raises(HTTPException):
        f.change(m, fix.model_copy(update=dict(field="numbers", before="15", value="51")))
    with pytest.raises(HTTPException):
        f.correct("XYZ", f.Correction(before="XYZ", after="ABC", reason="错字", evidence="右栏"))
    m["source"] = "【第2页】\nHP 15"
    assert f.originals(m)[2].startswith("\nHP 51")
    data = f.structured({}, "dnd", "力量16 敏捷13 体质14 智力3 感知10 魅力3")
    assert len(data["sections"][0]["fields"]) == 6


def test_monster_scores_must_match_the_same_creature():
    original = "Armor Class 16\nHit Points 58\nSTR DEX CON INT WIS CHA\n16 (+3) 13 (+1) 14 (+2) 3 (-4) 10 (+0) 3 (-4)"
    translated = "护甲等级：16\n生命值：58\n力量16 敏捷13 体质14 智力3 感知10 魅力3"
    assert not list(f.stat_issues(translated, [original], "dnd"))
    assert "六维与同一来源数据块不一致" in list(
        f.stat_issues(translated.replace("力量16", "力量17"), [original], "dnd")
    )
