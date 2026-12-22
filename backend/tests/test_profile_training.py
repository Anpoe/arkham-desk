from backend.routers.characters.core import _coerce_all
from backend.services.characters.class_options import with_class_options
from backend.services.characters.profile_training import linked_entry, preserve_legacy_languages
from backend.services.characters.schema import compute_values, validate_schema


def test_profile_training_keeps_manual_language_and_links_guaranteed_options(monkeypatch):
    monkeypatch.setattr(
        "backend.services.characters.profile_training.TRAINING",
        {
            "class-a": {"weapon_proficiencies": "简单武器", "armor_training": ["Light"]},
            "race-a": {"languages": "通用语、龙语"},
            "background-a": {"tool_proficiencies": "书法工具", "language_choices": 2},
        },
    )
    content_types = {
        kind: {"fields": {"name": {"type": "text"}}}
        for kind in ("class", "race", "background", "feature")
    }
    fields = {
        name: {"type": "content_ref", "content_type": kind}
        for name, kind in (("klass", "class"), ("race", "race"), ("background", "background"))
    }
    fields.update(
        features={"type": "content_list", "content_type": "feature"},
        languages={"type": "textarea"},
        weapon_proficiencies={"type": "textarea"},
        tool_proficiencies={"type": "textarea"},
    )
    raw = {"id": "dnd-5e-2014", "name": "Test", "fields": fields, "content_types": content_types}
    document = validate_schema(with_class_options(raw), stored=True)
    data = {
        "klass": {"_ref": "class-a"},
        "race": {"_ref": "race-a"},
        "background": {"_ref": "background-a"},
        "languages": "旧卡备注：自定语",
    }
    converted = preserve_legacy_languages(document, data)
    assert data["languages"] == "旧卡备注：自定语"
    assert converted["languages"][0]["name"] == "旧卡备注：自定语"
    assert _coerce_all(document, data)["languages"] == converted["languages"]
    entries = {
        key: linked_entry(document["id"], key, {}) for key in ("class-a", "race-a", "background-a")
    }
    computed = compute_values(document, converted, entries)
    assert computed["cn_linked_languages"] == "通用语、龙语"
    assert computed["cn_language_choices"] == 2
    assert computed["cn_linked_armor"] == "轻甲"
    assert document["fields"]["languages"]["catalog_filters"] == {"category": "language"}

def test_temporary_maximum_can_be_cleared_without_changing_other_hp():
    fields = {"klass": {"type": "text"}, "features": {"type": "text"}}
    hp = {"hp_max": 26, "hp_current": 20, "hp_temp": 4}
    fields.update({name: {"type": "number"} for name in hp})
    raw = {"id": "dnd-5e-2014", "name": "Test", "fields": fields}
    document = validate_schema(with_class_options(raw), stored=True)
    for value in (5, -5, 0, None):
        data = {**hp, "hp_max_temp": value}
        assert _coerce_all(document, data) == data


def test_combat_effects_and_equipment_survive_save_and_follow_attunement():
    from backend.services.characters.profile_training import combat_fields, equipment_formulas

    fields = {"equipment": {"type": "content_list", "content_type": "item",
                            "per_entry_fields": {"equipped": {"type": "checkbox"},
                                                 "attuned": {"type": "checkbox"}}}}
    combat_fields(fields)
    formulas = {"spell_attack": {}, "spell_save_dc": {}}
    equipment_formulas(formulas, False)
    document = {"fields": fields, "computed": formulas}
    data = _coerce_all(document, {
        "mount": "灰马",
        "battle_effects": [{"name": "法师护甲", "description":"未穿甲时生效"}, {"name": "祝福", "attack": 2}, {"name":"召狼","item_spell_creature":"狼","item_spell_hp":"16","summon_hp":7}],
        "battle_resources": [{"name": "术法点", "used": 1}],
        "equipment": [{"_ref": "wand", "_source": "test", "_per": {
            "equipped": True, "extra_spell": 2, "extra_dc": 1, "item_spell": "庇护术","item_spell_level":1,"item_spell_description":"法术说明","item_spell_summon":True,"item_spell_creature":"狼","item_spell_stats":"AC 13","item_spell_hp":"16"}}],
    })
    assert data["battle_effects"][2]["summon_hp"] == 7
    assert data["equipment"][0]["_per"]["item_spell_hp"] == "16"
    assert data["battle_effects"][0]["description"] == "未穿甲时生效"
    assert data["mount"] == "灰马"
    assert data["battle_resources"][0]["used"] == 1
    assert data["equipment"][0]["_per"]["item_spell"] == "庇护术"
    assert data["equipment"][0]["_per"]["item_spell_stats"] == "AC 13"
    data.update(dexterity_mod=2, proficiency=3, spell_mod=2)
    entries = {"wand": {"name": "魔杖", "qty": 1, "needs_attunement": True}}
    values = compute_values(document, data, entries)
    assert values["armor_class"] == 15
    assert values["spell_attack"] == "+7"
    data["equipment"][0]["_per"]["attuned"] = True
    entries["wand"].update(ac_base=16, armor_kind="Heavy")
    values = compute_values(document, data, entries)
    assert values["armor_class"] == 16
    assert not values["cn_mage_armor"]
    assert values["spell_attack"] == "+9"
    assert values["spell_save_dc"] == 14

def test_style_bonuses_depend_on_armor_and_do_not_stack_across_sources():
    from backend.services.characters.profile_training import equipment_formulas

    computed = {}
    equipment_formulas(computed, False)
    document = {"fields": {k: {"type": "content_list"} for k in ["equipment", "optional_features", "feats"]},
                "computed": computed}
    data = {"dexterity_mod": 2, "equipment": [], "optional_features": [{"_ref": "defense"}, {"_ref": "duel"}],
            "feats": [{"_ref": "defense"}, {"_ref": "bow"}]}
    entries = {"defense": {"name": "防御"}, "duel": {"name": "对决"}, "bow": {"name": "箭术"},
               "mail": {"name": "链甲", "ac_base": 16, "armor_kind": "Heavy", "qty": 1},
               "shield": {"ac_base": 2, "armor_kind": "Shields", "qty": 1}}
    assert compute_values(document, data, entries)["armor_class"] == 12
    data["equipment"].append({"_ref": "shield", "_per": {"equipped": True}})
    assert compute_values(document, data, entries)["armor_class"] == 14
    data["equipment"].append({"_ref": "mail", "_per": {"equipped": True}})
    result = compute_values(document, data, entries)
    assert result["armor_class"] == 19
    assert result["cn_dueling"] and result["cn_archery"]
    data.update(optional_features=[], feats=[])
    assert compute_values(document, data, entries)["armor_class"] == 18
