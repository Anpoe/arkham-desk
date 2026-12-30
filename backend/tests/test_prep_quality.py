from types import SimpleNamespace as Obj

import pytest

from backend.services import prep_quality as quality, random_tables, prep_stages
from backend.services.desk_protocol import Entry
from backend.tests.test_unified_prep import local as local, client as client, desk as desk, game as game

TABLE = "| 1d2 | 结果 |\n|---|---|\n|1|2d4+1 只海豚|\n|2|靠近才攻击|"
SOURCE = "D2 Island encounters\n1 2d4 + 1 dolphins\n2 attacks if approached"


def card(**kw):
    return Entry.model_validate(dict(id="a", kind="规则", name="近岸", quote="Island", text=TABLE) | kw)


def test_table_and_evidence(monkeypatch):
    with pytest.raises(ValueError, match="随机表"):
        quality.card_check(card(), SOURCE)
    table = card(kind="随机表", sources=[dict(quote=line) for line in SOURCE.splitlines()[1:]])
    quality.card_check(table, SOURCE)
    with pytest.raises(ValueError):
        quality.card_check(table.model_copy(update={"sources": table.sources[:1]}), SOURCE)
    with pytest.raises(ValueError):
        quality.card_check(table.model_copy(update={"text": TABLE.replace("2d4", "3d4")}), SOURCE)
    monkeypatch.setattr(random_tables.secrets, "randbelow", lambda n: 0)
    assert random_tables.draw(TABLE)["result"] == "3 只海豚"


def test_quality():
    for text in ["【数据速查】\nundefined", "护甲等级 12\n生命值 11（2d8+2）"]:
        with pytest.raises(ValueError):
            quality.card_check(card(kind="怪物", text=text), SOURCE)
    quality.card_check(card(kind="怪物", text="只见足迹，未交战。"), SOURCE)
    with pytest.raises(ValueError):
        prep_stages.protect({"cards":[dict(id="a",numbers="护甲等级12\n生命值11")]},
                            Obj(cards=[card(numbers="护甲等级11\n生命值12")], plans=[]))


def test_routes():
    p = Obj(start="a",rooms=[Obj(id=x,inferred=True) for x in "abc"],links=[], notes=[])
    assert not quality.connected(p)
    p.links.append(Obj(a="a", b="b", oneWay=False, uncertain=False))
    assert not quality.connected(p)
    p.links.append(Obj(a="b", b="c", oneWay=False, uncertain=False))
    assert quality.connected(p)


def test_archive_and_manual():
    table = card(kind="随机表", sources=[dict(quote=line) for line in SOURCE.splitlines()[1:]])
    data = prep_stages.Archive(cards=[table],chapter=dict(rules="D&D 5e",notes=[
        dict(name="近岸",kind="随机表",text=TABLE,quote="Island")]))
    seg = dict(document="doc",page=1)
    prep_stages.check_archive(data,seg,SOURCE,"dnd")
    data.chapter.notes[0].kind = "规则"
    with pytest.raises(ValueError, match="骰表"):
        prep_stages.check_archive(data,seg,SOURCE,"dnd")


def test_english_stats():
    from backend.routers import table
    source = "Armor Class —_—_16\nHit points 58\nArmor Class 12\nHit Points 11"
    assert quality.coverage(source)["战斗数据块"] == 2
    for hp in [11,58]:
        row = card(kind="怪物",text="水下生物",numbers=f"护甲等级：12\n生命值：{hp}")
        warnings = []
        table.verify_stat_source(row,{1:source},warnings)
        assert bool(warnings) == (hp == 58)


def test_catalog_protects_custom_stats():
    rows = [dict(id="king",kind="怪物",numbers="生命值：70"),dict(id="guard",kind="怪物")]
    hit = dict(source="图鉴",name="护卫",text="生命值：10",tags=[])
    quality.enrich(rows,dict(king=hit,guard=hit))
    assert rows[0]["numbers"] == "生命值：70"
    assert rows[1]["numbers"] == "生命值：10" and "图鉴" in rows[1]["statSource"]


def test_reading_accountability():
    reading = {"highlights":[dict(label="提示",quote="knock")]}
    archive = prep_stages.Archive(cards=[card(text="敲击提示")],chapter=dict(rules="D&D 5e",notes=[]))
    with pytest.raises(ValueError,match="提示"):
        quality.account(reading, archive)
    archive.cards[0].quote = "a knock on the wall"
    assert quality.account(reading,archive) == {"提示":["a"]}
    with pytest.raises(ValueError, match="分栏"):
        quality.card_check(card(kind="宝藏与物品",text="【效果与条件】\n调查 DC12见小孔，奥秘 DC15见符文"),"")
    assert not quality.review_checks("DC 12 and DC 12",[dict(kind="规则",text="DC12见小孔，DC12发现")])["待核"]


def test_real_prompt_parity():
    for system in ["coc","dnd"]:
        guide = quality.guide(system)
        assert "口吻" in guide and "扮演" in guide and "numbers" in guide
        assert "关联卡全名" not in guide and "输出示例" not in guide


def test_duplicate_block_and_unrelated_dice():
    source = "Armor Class 12\nHit Points 11\nArmor Class 16\nHit Points 58"
    monster = card(kind="怪物", text="守卫", numbers="护甲等级12\n生命值11")
    assert quality.missing(source, [monster, monster])
    assert not quality.missing(source,[monster,monster.model_copy(update={"numbers":"护甲等级16\n生命值58"})])
    assert not quality.missing("参照其他书的追逐表，受 1d6 伤害。\n|\n1\n6", [])
    assert not quality.coverage("D6 任意选项\n1. 开始\n3. 结束").get("随机表")


def test_rejected_draft_and_repair(local):
    import json
    from uuid import uuid4
    from backend.tests.test_unified_prep import output
    c,user,connect,spec = local
    _,call=connect()
    task = call(action="create",arguments=dict(spec,unified=True,max_requests=10))
    key=task["id"]
    for i,stage in enumerate(["read","read","plan","archive","archive","review","review","rehearse"]):
        request=str(uuid4())
        part=call(action="continue",task_id=key,arguments=dict(request_id=request,offset=i))
        assert part["stage"] == stage
        result = output(stage,part["source"],i if i<2 else (i-3)%2)
        def submit(draft):
            return call(action="submit",task_id=key,arguments=dict(request_id=request,draft=json.dumps(draft)))
        if i==0:
            result["highlights"]=[dict(label="入场",quote="钟楼")]
        if i==3:
            assert "独立" in part["instructions"] and "扮演" in part["instructions"]
            for bad in [TABLE, "【数据速查】\nundefined"]:
                invalid = result | dict(cards=[result["cards"][0] | dict(text=bad)])
                failure = submit(invalid)
                assert failure["workflow"]["phase"]=="repair"
        reply=submit(result)
        assert reply.get("offset")==i+1,reply
    report=call(action="report",task_id=key,arguments={})
    assert report["audit"]["coverage"][0]["matched"]=={"入场":["scene"]}
    assert reply["used"]==8
    edition=call(action="publish",task_id=key,arguments=dict(revision=3))
    from backend.routers import table_data
    from backend.services import prep_tasks
    from contextlib import closing
    with closing(table_data.connect()) as db:
        mod=prep_tasks.read_module(db,user.id,edition)
    assert not mod["scenePlans"]
    assert any("展示建议" in w for w in mod["prepReport"])



def test_dnd_editor_format():
    source = "Armor Class 12\nHit points 11\nSpeed Swim 60 ft.\nSTR DEX CON INT WIS CHA\nACTIONS\nSlam."
    block = card(kind="怪物",text="近岸出没",numbers="护甲等级12\n生命值11")
    with pytest.raises(ValueError, match="分行"):
        quality.validate_dnd_block(block, source)
    block.numbers="护甲等级：12\n生命值：11"
    with pytest.raises(ValueError, match="动作"):
        quality.validate_dnd_block(block, source)
    block.numbers+="\n速度：游泳60尺\n力量14 敏捷13 体质13 智力6 感知12 魅力7\n【动作】\n撞击：触及5尺"
    quality.validate_dnd_block(block, source)
