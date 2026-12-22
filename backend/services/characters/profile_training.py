"""Expose fixed proficiency links and language picks for the local D&D sheets."""

import json
from pathlib import Path

from typing import Any

SHEET_IDS = {"dnd-5e-2014", "dnd-5e-2024"}
ORIGINS = ("klass", "subclass", "race", "subrace", "species", "background")
ARMOR_NAMES = {"Light": "轻甲", "Medium": "中甲", "Heavy": "重甲", "Shields": "盾牌"}
TRAINING = json.loads(Path(__file__).with_name("dnd_training.json").read_text(encoding="utf-8"))


READING = json.loads(Path(__file__).with_name("dnd_reading.json").read_text(encoding="utf-8"))
LINKS = json.loads(Path(__file__).with_name("dnd_links.json").read_text(encoding="utf-8"))
PICKER = json.loads(Path(__file__).with_name("dnd_picker.json").read_text(encoding="utf-8"))
PICKER_FIELDS = {
    "item": ["category", "pick_kind", "weapon_type", "pick_price"],
    "feat": ["category", "pick_theme", "pick_ability", "pick_requirement", "pick_spell"],
    "magic_item": ["item_type"],
}


ITEM_LINKS = json.loads(Path(__file__).with_name("dnd_item_links.json").read_text(encoding="utf-8"))

ARMOR = {
    "钉刺甲": ("Medium", True),
    "布甲": ("Light", True), "皮甲": ("Light", False), "镶钉皮甲": ("Light", False),
    "兽皮甲": ("Medium", False), "链甲衫": ("Medium", False), "鳞甲": ("Medium", True),
    "胸甲": ("Medium", False), "半身板甲": ("Medium", True),
    "环甲": ("Heavy", True), "链甲": ("Heavy", True), "板条甲": ("Heavy", True),
    "板甲": ("Heavy", True), "盾牌": ("Shields", False),
}


def combat_fields(fields: dict) -> None:
    def rows(label, columns):
        return {"type": "list", "label": label, "columns": [
            {"key": key, "type": kind, "label": title} for key, kind, title in columns
        ]}

    summon = [
        ("_creature", "text", "召唤物"), ("_hp", "text", "生命值上限"),
        ("_ac", "text", "护甲等级"), ("_speed", "text", "速度"),
        ("_hit", "text", "攻击加值"), ("_damage", "text", "伤害与类型"),
        ("_stats", "textarea", "特性与动作"),
    ]
    fields["battle_effects"] = rows("生效中", [
        ("description", "textarea", "法术描述"),
        ("name", "text", "效果"), ("caster", "text", "来源"), ("duration", "text", "持续时间"),
        ("ac", "number", "护甲加值"), ("attack", "number", "攻击加值"),
        *(("item_spell" + suffix, kind, label) for suffix, kind, label in summon),
        ("summon_hp", "number", "召唤物当前生命值"),
        ("temporary", "checkbox", "战斗结束移除"),
    ])
    fields["battle_resources"] = rows("职业与专长资源", [
        ("name", "text", "资源"), ("used", "number", "已用"), ("cap", "number", "上限"),
    ])
    fields["mount"] = {"type": "text", "label": "坐骑"}
    for key in ("equipment", "magic_items"):
        if key not in fields:
            continue
        per = dict(fields[key].get("per_entry_fields", {}))
        if "qty" in per:
            per["qty"] = {"default": 1, **per["qty"]}
        for prop, label in (("hit", "武器命中"), ("damage", "武器伤害"), ("spell", "法术攻击"),
                            ("dc", "法术 DC"), ("ac", "护甲加值")):
            per["extra_" + prop] = {"type": "number", "label": label}
        for suffix, kind, label in (
            ("", "text", "授予法术"), ("_level", "number", "环阶"),
            ("_time", "text", "施法时间"), ("_range", "text", "距离"),
            ("_duration", "text", "持续时间"), ("_description", "textarea", "法术描述"),
            ("_focus", "checkbox", "需要专注"), ("_active", "checkbox", "正在专注"),
            ("_summon", "checkbox", "召唤法术"), *summon,
        ):
            per["item_spell" + suffix] = {"type": kind, "label": label}
        per["item_spell_level"].update(min=0, max=9)
        per["weapon_base"] = {"type": "text", "label": "基础武器"}
        per["weapon_dice"] = {"type": "text", "label": "伤害骰"}
        fields[key] = {**fields[key], "per_entry_fields": per}


def equipment_formulas(computed: dict, revised: bool) -> None:
    worn = "row.equipped && row.qty != 0 && row.qty != '0' && row.ac_base > 0"
    body = worn + " && row.armor_kind != 'Shields'"
    dex = "(row.armor_kind == 'Heavy' ? 0 : (row.armor_kind == 'Medium' ? min(dexterity_mod, cn_medium_master ? 3 : 2) : dexterity_mod))"
    base_ac = "row.ac_base + ((not row.needs_attunement || row.attuned) ? row.enchantment : 0)"
    formulas = {
        "cn_medium_master": "count_each(feats, row.name == '中甲大师') > 0",
        "cn_shield": f"count_each(equipment, {worn} && row.armor_kind == 'Shields') > 0",
        "cn_body_count": f"count_each(equipment, {body})",
        "cn_noisy": f"count_each(equipment, {body} && row.noisy && not (cn_medium_master && row.armor_kind == 'Medium')) > 0",
        "cn_required": f"max_each(equipment, row.min_str, {body}, 0)",
        "cn_slow": "cn_required > strength_score && ref(race, 'name') != '矮人'",
        "cn_speed": "max(0, speed - (cn_slow ? 10 : 0))",
        "cn_gwm": "count_each(feats, row.name == '巨武器大师') > 0",
        "cn_polearm": "count_each(feats, row.name == '长柄武器大师') > 0",
        "armor_class": f"max_each(equipment, {base_ac} + {dex}, {body}, (cn_mage_armor ? 13 : 10) + dexterity_mod) + cn_extra_ac + armor_bonus + cn_shield_ac + cn_protection + cn_bracers + (cn_defense && cn_body_count > 0 ? 1 : 0)",
    }
    for key, style in (("cn_defense", "防御"), ("cn_dueling", "对决"), ("cn_archery", "箭术")):
        formulas[key] = (f"count_each(feats, row.name == '{style}') > 0 || "
                         f"count_each(optional_features, row.name == '{style}') > 0")
    enabled = "row.equipped && row.qty != 0 && row.qty != '0' && (not row.needs_attunement || row.attuned)"
    formulas["cn_mage_armor"] = ("cn_body_count == 0 && count_each(battle_effects, "
                                 "row.name == '法师护甲' || row.name == '法术护甲' || row.name == 'Mage Armor') > 0")
    formulas["cn_extra_ac"] = f"sum_each(equipment, row.extra_ac, {enabled}) + sum_each(battle_effects, row.ac)"
    formulas["cn_effect_attack"] = "sum_each(battle_effects, row.attack)"
    if "spell_attack" in computed:
        formulas["spell_attack"] = f"signed(proficiency + spell_mod + cn_effect_attack + sum_each(equipment, row.extra_spell, {enabled}))"
    if "spell_save_dc" in computed:
        formulas["spell_save_dc"] = f"8 + proficiency + spell_mod + sum_each(equipment, row.extra_dc, {enabled})"
    formulas["cn_revised"] = "1" if revised else "0"
    if revised:
        formulas["cn_noisy"] = f"count_each(equipment, {body} && row.noisy) > 0"
        formulas["cn_slow"] = "cn_required > strength_score"
    training = "armor_" if revised else "cn_trained_"
    lacks = " || ".join(f"(row.armor_kind == '{kind}' && not {training}{kind.lower()})"
                        for kind in ARMOR_NAMES)
    formulas["cn_untrained"] = (f"count_each(equipment, {worn} && ({lacks})) > 0"
                                f" || (shield && not {training}shields)")
    formulas["cn_shield_ac"] = f"max_each(equipment, {base_ac}, " + worn + " && row.armor_kind == 'Shields', 0)"
    formulas["cn_shield_ac"] = "max(shield ? 2 : 0, " + formulas["cn_shield_ac"] + ")"
    formulas["cn_protection"] = " + ".join(
        f"max_each(magic_items, row.protection_bonus, row.equipped && row.attuned && row.qty != 0 && row.protection == '{kind}', 0)"
        for kind in ("Ring", "Cloak"))
    formulas["cn_bracers"] = ("(cn_body_count == 0 && not shield && not cn_shield) ? "
        "max_each(magic_items, row.protection_bonus, row.equipped && row.attuned && row.qty != 0 && row.protection == 'Bracers', 0) : 0")
    for key, formula in formulas.items():
        formula = formula.replace("(equipment,", "(inventory_rows(equipment, magic_items),")
        computed[key] = {**computed.get(key, {}), "formula": formula}



def linked_entry(schema_id: str, entry_id: str, data: dict) -> dict:
    if schema_id not in SHEET_IDS:
        return data
    if schema_id == "dnd-5e-2014" and entry_id in READING:
        data = {**data, "_reading": READING[entry_id]}
    if entry_id in ITEM_LINKS:
        rules = ITEM_LINKS[entry_id]
        data = {"qty": 1, **data, "_item_rules": rules, "needs_attunement": bool(rules.get("requiresAttunement"))}
        base = str(rules.get("baseItem", "")).split("|")[0]
        code = str(rules.get("type", "")).split("|")[0]
        if code in ("M", "R") and rules.get("dmg1"):
            data.setdefault("damage", rules["dmg1"])
        if rules.get("protection"):
            data.update(protection=rules["protection"], protection_bonus=int(rules["bonusAc"]))
        if base in ARMOR and rules.get("ac"):
            kind, noisy = ARMOR[base]
            bonus = str(rules.get("bonusAc", "0")).lstrip("+")
            data.update(armor_kind=kind, noisy=bool(rules.get("stealth", noisy)),
                        min_str=int(rules.get("strength") or 0), ac_base=int(rules["ac"]),
                        enchantment=int(bonus) if bonus.isdigit() else 0,
                        needs_attunement=bool(rules.get("requiresAttunement")))
    if data.get("name") in ARMOR and data.get("armor_class"):
        kind, noisy = ARMOR[data["name"]]
        try:
            data = {"qty": 1, "ac_base": int(data["armor_class"]), "armor_kind": kind,
                    "min_str": int(data.get("strength") or 0), "noisy": noisy, **data}
        except (ValueError, TypeError):
            pass
    if entry_id in LINKS:
        data = {**LINKS[entry_id], **data}
    metadata = PICKER.get(entry_id)
    if metadata:
        data = {**data, **metadata}
    training = TRAINING.get(entry_id)
    if not training:
        return data
    # Authored values win when a pack already supplies structured properties.
    merged = {**training, **data}
    armor = merged.get("armor_training") or []
    if isinstance(armor, list):
        merged["cn_armor_names"] = "、".join(
            ARMOR_NAMES.get(key, key) for key in armor if isinstance(key, str)
        )
    return merged


def _refs(fields: dict, prop: str) -> list[str]:
    return [f"ref({field}, '{prop}')" for field in ORIGINS if field in fields]


def _join(parts: list[str]) -> str:
    segments = []
    for part in parts:
        if segments:
            previous = " or ".join(f"{value} != ''" for value in parts[: len(segments)])
            segments.append(f"({part} != '' and ({previous}) ? concat('、', {part}) : {part})")
        else:
            segments.append(part)
    return f"concat({', '.join(segments)})" if segments else "''"


def with_profile_training(document: dict) -> dict:
    fields = dict(document.get("fields") or {})
    languages = fields.get("languages")
    if not languages:
        return document
    fields["languages"] = {
        "type": "content_list",
        "label": languages.get("label") or "Languages",
        "content_type": "rule",
        "allow_freeform": True,
        "catalog_filters": {"category": "language"},
        "preserve_text": True,
    }
    for name, prop in (
        ("weapon_proficiencies", "weapon_proficiencies"),
        ("weapon_training", "weapon_proficiencies"),
        ("tool_proficiencies", "tool_proficiencies"),
        ("tool_training", "tool_proficiencies"),
    ):
        if name in fields:
            fields[name] = {**fields[name], "default_from": _join(_refs(fields, prop))}
    if "armor_training" in fields:
        picks = _refs(fields, "armor_training")
        if picks:
            fields["armor_training"] = {
                **fields["armor_training"],
                "default_from": "choice_union(" + ", ".join(picks) + ")",
            }
    for name, value in (
        ("armor_light", "Light"),
        ("armor_medium", "Medium"),
        ("armor_heavy", "Heavy"),
        ("armor_shields", "Shields"),
    ):
        if name in fields:
            parts = [f"contains({pick}, '{value}')" for pick in _refs(fields, "armor_training")]
            feat = {"Light": "轻甲运用", "Medium": "中甲运用", "Heavy": "重甲运用", "Shields": "轻甲运用"}[value]
            if 'feats' in fields:
                parts.append(f"count_each(feats, row.name == '{feat}') > 0")
            if parts:
                fields[name] = {**fields[name], "default_from": " or ".join(parts)}

    computed = dict(document.get("computed") or {})
    computed.update(
        {
            "cn_linked_languages": {"formula": _join(_refs(fields, "languages"))},
            "cn_linked_armor": {"formula": _join(_refs(fields, "cn_armor_names"))},
            "cn_language_choices": {
                "formula": " + ".join(_refs(fields, "language_choices")) or "0"
            },
        }
    )
    if document.get("id") in SHEET_IDS and "armor_class" in computed and "equipment" in fields:
        revised = document["id"] == "dnd-5e-2024"
        if "magic_items" in fields:
            magic = fields["magic_items"]
            fields["magic_items"] = {**magic, "per_entry_fields": {
                **magic.get("per_entry_fields", {}), "equipped": {"type": "checkbox", "label": "装备"}}}
        combat_fields(fields)
        equipment_formulas(computed, revised)
        for ability in ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"):
            save = ability + "_save"
            if save in computed:
                old = computed[save]
                computed[save] = {**old, "formula": f"signed(({old['formula']}) + cn_protection)"}
        if not revised:
            # A feat can grant training even on a card with manually selected armor.
            for kind, feat in (("Light", "轻甲运用"), ("Medium", "中甲运用"),
                               ("Heavy", "重甲运用"), ("Shields", "中甲运用")):
                computed["cn_trained_" + kind.lower()] = {
                    "formula": f"contains(armor_training, '{kind}') || count_each(feats, row.name == '{feat}') > 0"}
        if "initiative" in computed:
            bonus = "proficiency" if revised else "5"
            computed["initiative"] = {**computed["initiative"], "formula":
                f"signed(dexterity_mod + (count_each(feats, row.name == '警觉') > 0 ? {bonus} : 0))"}
        if not revised and "passive_perception" in computed:
            base = computed["passive_perception"]
            computed["passive_perception"] = {**base, "formula": base["formula"] +
                " + (count_each(feats, row.name == '观察力') > 0 ? 5 : 0)"}
        hp = fields.get("hp_max", {}).get("default_from")
        if hp:
            if revised:
                hp = hp.replace("constitution - 10", "constitution + constitution_bonus - 10")
            fields["hp_max"] = {**fields["hp_max"], "default_from":
                f"({hp}) == '' ? '' : ({hp}) + (count_each(feats, row.name == '健壮') > 0 ? 2 * level : 0)"}
        speed = fields.get("speed", {}).get("default_from")
        if speed:
            feat = "飙速跑者" if revised else "灵活移动"
            fields["speed"] = {**fields["speed"], "default_from":
                f"(({speed}) ? ({speed}) : 30) + (count_each(feats, row.name == '{feat}') > 0 ? 10 : 0)"}
    return {**document, "fields": fields, "computed": computed}


def preserve_legacy_languages(document: dict, data: dict[str, Any]) -> dict[str, Any]:
    field = (document.get("fields") or {}).get("languages", {})
    value = data.get("languages")
    if not field.get("preserve_text") or not isinstance(value, str):
        return data
    # Keep a handwritten phrase intact. Once saved it uses a regular inline row.
    rows = [{"_inline": True, "name": value[:200], "description": value}] if value.strip() else []
    return {**data, "languages": rows}
