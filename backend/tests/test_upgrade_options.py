from types import SimpleNamespace

from backend.services.characters.optional_catalog import FEATURE_TYPES, optional_catalog


def test_upgrade_option_filter_separates_fighting_styles_from_other_choices():
    entries = [
        SimpleNamespace(entry_id=key, data={"category": "optionalfeature"})
        for key in FEATURE_TYPES
    ]
    for family in ("FS:P", "FS:F", "FS:B", "FS:R", "EI", "MM", "MV:B", "AI", "AS", "PB", "RN", "ED"):
        filters = {"category": "optionalfeature", "upgrade_option": family}
        result, _ = optional_catalog("dnd-5e-2014", "rule", entries, filters)
        expected = [e for e in entries if family in FEATURE_TYPES[e.entry_id]]
        assert result == expected and result
        assert filters == {"category": "optionalfeature"}


def test_revised_fighting_styles_include_only_the_matching_alternative():
    feats = [
        SimpleNamespace(name=name, data={"category": category})
        for name, category in [
            ("对决", "战斗风格"),
            ("守护", "战斗风格"),
            ("受祝福的勇士", "FS:P"),
            ("德鲁伊教战士", "FS:R"),
            ("其他", "通用"),
        ]
    ]
    for family, expected in [
        ("FS:P", feats[:3]),
        ("FS:B", feats[:1]),
        ("FS:R", feats[:2] + feats[3:4]),
    ]:
        filters = {"upgrade_option": family}
        assert optional_catalog("dnd-5e-2024", "feat", feats, filters) == (expected, None)
        assert not filters
