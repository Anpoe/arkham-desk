from unittest.mock import patch

from backend.routers.characters.core import _coerce_all
from backend.services.characters.feature_choices import CHOICES, TRAINING, feature_choices
from backend.services.characters.sheet_values import automatic_grants


def test_hunter_exclusive_features_follow_picks_without_losing_manual_rows():
    schema = "dnd-5e-2014"
    key, rule = next((k, r) for k, r in CHOICES[schema].items() if r["title"] == "猎杀技艺")
    options = rule["options"]
    all_ids = ", ".join([key, *sum(options.values(), [])])
    document = {
        "id": schema,
        "fields": {"subclass": {"type": "content_ref"}, "features": {"type": "content_list"}},
        "automatic_grants": {"features": [{"field": "subclass", "by_level": True}]},
    }
    entries = {"hunter": {"grants_3": all_ids, "grants_all": all_ids}}
    manual = {"_inline": True, "name": "custom"}
    data = {"level": 3, "subclass": {"_ref": "hunter"}, "features": [manual]}
    with patch("backend.services.characters.sheet_values.resolved_entries", return_value=entries):
        data = automatic_grants(None, document, data, "")
        assert data["features"] == [manual, {"_ref": key}]
        for name, children in options.items():
            changes = _coerce_all(document, {"_feature_choices": {key: name, "fake": name}})
            assert changes["_feature_choices"] == {key: name}
            data = automatic_grants(None, document, {**data, **changes}, "")
            assert data["features"] == [manual, {"_ref": key}, {"_ref": children[0]}]
            assert automatic_grants(None, document, data, "") == data
        lower = automatic_grants(None, document, {**data, "level": 2}, "")
        assert lower["features"] == [manual]
        assert "feature_choices" not in lower["_automatic_grants"]


def test_training_choices_follow_levels_and_filter_catalog_values():
    schema = "dnd-5e-2024"
    parent = TRAINING["artificer"]
    key = parent + ":plans"
    managed = {}
    feature_choices(schema, [parent], managed, {}, 2)
    group = managed["feature_choices"][0]
    assert group["amount"] == 4
    assert all(TRAINING["plans"][n] == 2 for n in group["options"])
    feature_choices(schema, [parent], managed, {}, 14)
    assert len(managed["feature_choices"][0]["options"]) == len(TRAINING["plans"])
    result = _coerce_all({"id": schema}, {"_feature_choices": {key: ["次元袋", "次元袋", "fake", None]}})
    assert result["_feature_choices"] == {key: ["次元袋"]}


def test_training_mastery_and_subclass_grants_are_scoped():
    schema = "dnd-5e-2024"
    for parent, owner in TRAINING["mastery"].items():
        managed = {}
        feature_choices(schema, [parent], managed, {}, 10)
        group = managed["feature_choices"][0]
        assert group["amount"] == (5 if owner == "战士" else 4 if owner in ("野蛮人", "萨满祭司") else 2)
        assert ("长弓 · 缓速" in group["options"]) == (owner not in ("野蛮人", "萨满祭司"))
        feature_choices(schema, [], managed, {}, 10)
        assert "feature_choices" not in managed


def test_order_choices_drive_spell_sources_without_duplicate_path_prompt():
    from backend.services.characters.spell_grants import reconcile_spells

    schema = "dnd-5e-2024"
    for title, caster in [("圣职", "奇术使"), ("原初职能", "术师")]:
        key, rule = next((k, r) for k, r in CHOICES[schema].items() if r["title"] == title and not r.get("owner"))
        for name in rule["options"]:
            data = {"features": [{"_ref": key}], "_feature_choices": {key: name}}
            managed = {}
            feature_choices(schema, [key], managed, data, 1)
            reconcile_spells(schema, data, 1, managed)
            assert data["_spell_paths"][key] == name
            options = managed.get("spell_options", [])
            assert bool(options) == (name == caster)
            if options:
                assert not options[0]["paths"]
                assert options[0]["picks"][0]["ranks"] == [0]
