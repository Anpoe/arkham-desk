import pytest
from backend.services import prep_core


def test_template_and_graph():
    rows=[dict(kind="怪物",name="唤角师 Horncaller",id="a",templateOnly=True,numbers="HP 20",text="附录"),
          dict(kind="人物",name="甲",id="b",templateName="唤角师",text="在场")]
    cards, templates=prep_core.edition(rows)
    assert len(cards)==1 and templates[cards[0]["templateName"]]=="HP 20"
    assert len(prep_core.edition(rows,["a"])[0])==2
    with pytest.raises(ValueError):
        prep_core.organize({"a":rows[0]},[dict(id="a",links=[dict(to="x",label="提及")])])
