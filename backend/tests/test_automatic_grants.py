"""Regressions for level-dependent and ancestry grants."""
from unittest.mock import patch

from backend.services.characters.sheet_values import automatic_grants


def test_grants_follow_level_and_pick_without_losing_manual_entries():
    document = {
        "fields": {"klass": {"type": "content_ref"}, "features": {"type": "content_list"}},
        "automatic_grants": {"features": [{"field": "klass", "by_level": True}]},
    }
    entries = {
        "wizard": {"grants_1": "first", "grants_3": "first, third", "grants_all": "first, third"},
        "fighter": {"grants_1": "other", "grants_all": "other"},
    }
    initial = {"klass": {"_ref": "wizard"}, "level": 1, "features": [{"_inline": True, "name": "Custom"}, {"_ref": "first"}]}
    with patch("backend.services.characters.sheet_values.resolved_entries", return_value=entries):
        first = automatic_grants(None, document, initial, "")
        assert first["features"] == initial["features"]
        third = automatic_grants(None, document, {**first, "level": 3}, "")
        assert third["features"][-1] == {"_ref": "third"}
        assert automatic_grants(None, document, third, "") == third
        lower = automatic_grants(None, document, {**third, "level": 1}, "")
        assert lower["features"] == first["features"]
        changed = automatic_grants(None, document, {**third, "klass": {"_ref": "fighter"}, "level": 1}, "")
        assert changed["features"] == [{"_inline": True, "name": "Custom"}, {"_ref": "other"}]
        cleared = automatic_grants(None, document, {**changed, "klass": None}, "")
        assert cleared["features"] == [{"_inline": True, "name": "Custom"}]


def test_race_and_subrace_grants_are_combined_without_duplicates():
    document = {
        "fields": {"race": {"type": "content_ref"}, "subrace": {"type": "content_ref"}, "traits": {"type": "content_list"}},
        "automatic_grants": {"traits": [{"field": "race", "property": "trait_ids"}, {"field": "subrace", "property": "trait_ids"}]},
    }
    with patch("backend.services.characters.sheet_values.resolved_entries", return_value={
        "elf": {"trait_ids": "darkvision, trance"}, "high": {"trait_ids": "cantrip, darkvision"},
    }):
        result = automatic_grants(None, document, {"race": {"_ref": "elf"}, "subrace": {"_ref": "high"}}, "")
        assert result["traits"] == [{"_ref": "darkvision"}, {"_ref": "trance"}, {"_ref": "cantrip"}]


def test_xp_controls_dnd_level_only_in_experience_mode():
    for edition in ("dnd-5e-2014", "dnd-5e-2024"):
        document = {"id": edition}
        for xp, expected in [(0, 1), (299, 1), (300, 2), (6500, 5), (355000, 20), (400000, 20)]:
            data = {"level": 7, "xp": xp}
            assert automatic_grants(None, document, data, "") == data
            data["_advancement"] = "xp"
            assert automatic_grants(None, document, data, "")["level"] == expected
            assert automatic_grants(None, {"id": "other"}, data, "") == data


def test_spell_grants_preserve_manual_spells_and_respect_replacements():
    from backend.services.characters.spell_grants import TABLES, reconcile_spells, remember_removals

    schema = "dnd-5e-2014"
    feature = "5et-cn-638d2b2eff0823ababa5444c"
    first = TABLES[schema][feature]["levels"]["1"][0]
    manual = {"_ref": first, "_per": {"learnedFrom": "Feat", "ability": "wisdom"}}
    managed = {}
    data = {"features": [{"_ref": feature}], "spells": [manual], "_automatic_grants": managed}
    reconcile_spells(schema, data, 1, managed)
    assert len(data["spells"]) == 3
    assert data["spells"][0]["_per"]["learnedFrom"] == "Feat"
    assert data["spells"][0]["_per"]["grantedBy"] == "灵能法术"
    reconcile_spells(schema, data, 9, managed)
    assert len(data["spells"]) == 11
    data["spells"].pop(1)
    remember_removals(data, data["spells"])
    reconcile_spells(schema, data, 1, managed)
    assert len(data["spells"]) == 2
    data["features"] = []
    reconcile_spells(schema, data, 1, managed)
    assert data["spells"] == [manual]


def test_revised_psionic_spells_are_always_prepared():
    from backend.services.characters.spell_grants import reconcile_spells

    data = {"features": [{"_ref": "5et-cn-1e8db30ba47f41b984d70562"}]}
    managed = {}
    reconcile_spells("dnd-5e-2024", data, 2, managed)
    assert not data.get("spells")
    reconcile_spells("dnd-5e-2024", data, 3, managed)
    assert len(data["spells"]) == 5
    assert all(row["_per"]["alwaysPrepared"] for row in data["spells"])


def test_additional_spell_sources_follow_levels_choices_and_manual_rows():
    from backend.services.characters.spell_grants import reconcile_spells

    schema = "dnd-5e-2014"
    initiate = "5et-cn-20cfa0b6d43d315a77e0db71"
    touched = "5et-cn-1af3ed060f2b1d565990d1f5"
    data = {
        "race": {"_ref": "5et-cn-0841acdefe9448de3c937332"},
        "feats": [{"_ref": initiate}, {"_ref": touched}],
        "optional_features": [{"_ref": "5et-cn-9791ba72e0cd84cfdd0d62ef"}],
        "spells": [{"_inline": True, "name": "Manual"}],
    }
    managed = {}
    reconcile_spells(schema, data, 1, managed)
    assert len(data["spells"]) == 3
    options = {item["name"]: item for item in managed["spell_options"]}
    assert [p["count"] for p in options["魔法学徒"]["picks"]] == [2, 1]
    assert options["精类之触"]["picks"][0]["ranks"] == [1]
    assert options["书之魔契"]["picks"][0]["count"] == 3
    data["_spell_paths"] = {initiate: "法师法术"}
    reconcile_spells(schema, data, 5, managed)
    assert len(data["spells"]) == 5
    assert managed["spell_options"][0]["picks"][0]["hint"] == "法师"
    data.update(race=None, feats=[], optional_features=[])
    reconcile_spells(schema, data, 5, managed)
    assert data["spells"] == [{"_inline": True, "name": "Manual"}]
    assert not managed.get("spell_options")


def test_lineage_grants_require_a_selected_branch():
    from backend.services.characters.spell_grants import reconcile_spells

    key = "5et-cn-81987a497edf281d83767c3f"
    data = {"species": {"_ref": key}}
    managed = {}
    reconcile_spells("dnd-5e-2024", data, 5, managed)
    assert not data.get("spells")
    assert "卓尔" in managed["spell_options"][0]["paths"]
    data["_spell_paths"] = {key: "卓尔"}
    reconcile_spells("dnd-5e-2024", data, 5, managed)
    assert len(data["spells"]) == 3
    data["_spell_paths"] = {}
    reconcile_spells("dnd-5e-2024", data, 5, managed)
    assert not data["spells"]


def test_catalog_renames_preserve_spell_paths_and_core_spell_identity():
    from backend.services.characters.spell_grants import clean_spell_paths, reconcile_spells

    land = "5et-cn-624f9d3f504b292755422d91"
    assert clean_spell_paths("dnd-5e-2014", {land: "极地"}) == {land: "寒带"}
    data = {"features": [{"_ref": "5et-cn-da777e1121aa9e1e678cce2c"}]}
    reconcile_spells("dnd-5e-2024", data, 13, {})
    ids = {row["_ref"] for row in data["spells"]}
    assert "5et-cn-7cd162621891831fbeac776b" in ids  # XPHB, 4th level
    assert "5et-cn-1e90f66d6c0d5de670fe34a5" not in ids  # WoW, 3rd level


def test_black_blade_oath_only_grants_selected_path_and_keeps_manual_spell():
    from backend.services.characters.spell_grants import reconcile_spells

    key = "5et-cn-27c08328f584a1becfc3f621"
    manual = {"_inline": True, "name": "manual"}
    data = {"subclass": {"_ref": key}, "spells": [manual]}
    managed = {}
    for path, extra in [(None, None), ("鲜血", "5et-cn-53dbd1c6b7f15811cbaba349"),
                        ("冰霜", "5et-cn-f8f8515c1892d0620ceff19b"), (None, None)]:
        data["_spell_paths"] = {key: path} if path else {}
        reconcile_spells("dnd-5e-2024", data, 3, managed)
        assert manual in data["spells"]
        refs = [row["_ref"] for row in data["spells"] if "_ref" in row]
        assert sorted(refs) == sorted(["5et-cn-9bb7bb4a2955b036f19b85a7"] + ([extra] if extra else []))
