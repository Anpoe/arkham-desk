from backend.routers.campaigns._helpers import strip_gm_secrets
from backend.text.wikilinks import iter_links


def test_blank_cells_do_not_consume_secret_markers():
    table = "|A|B|C|\n|---|:---:|---:|\n|1||3|\n"
    assert strip_gm_secrets(table + "\n||hidden||") == table + "\n"
    assert strip_gm_secrets(table + "|4||6|") == table + "|4||6|"
    assert "hidden" not in strip_gm_secrets(table + "|4| ||hidden|| |6|")


def test_inline_code_is_not_a_page_link():
    assert [m[1] for m in iter_links("See \x60[[literal]]\x60 and [[actual]]")] == ["actual"]
