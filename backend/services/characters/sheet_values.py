"""Reading a stored sheet back out: its re-validated schema and its references.

The character endpoints and the GM screen's party overview both draw characters
from stored rows, so the two steps they share live here rather than in either
router: re-validating a schema document on the way out, and resolving the
catalog entries a character's references point at.
"""
import logging
from bisect import bisect_right
from functools import cache
from typing import Any

from sqlalchemy.orm import Session

from ...models import CharacterSchema, ContentEntry, Ruleset, RulesetEntry
from . import rulesets as rs
from .feature_choices import feature_choices
from .class_options import with_class_options
from .profile_training import linked_entry
from .spell_grants import reconcile_spells
from .schema import SchemaError, validate_schema, compute_values, _build_context

logger = logging.getLogger("grimoire.characters")

__all__ = ["validated_document", "resolved_entries"]


XP_THRESHOLDS = (
    0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000,
    85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000,
)


def automatic_grants(db: Session, document: dict, data: dict, user_id: str) -> dict:
    """Reconcile schema-declared grants, retaining manually added list entries."""
    if document.get("id") in ("dnd-5e-2014", "dnd-5e-2024") and data.get("_advancement") == "xp":
        try:
            xp = max(0, min(9007199254740991, int(data.get("xp") or 0)))
        except (ValueError, TypeError, OverflowError):
            xp = 0
        data = {**data, "xp": xp, "level": bisect_right(XP_THRESHOLDS, xp)}
    rules = document.get("automatic_grants")
    if not isinstance(rules, dict):
        return data
    entries = resolved_entries(db, document, data, user_id)
    result = dict(data)
    previous = data.get("_automatic_grants")
    managed = dict(previous) if isinstance(previous, dict) else {}
    try:
        level = min(20, max(1, int(data.get("level", 1))))
    except (ValueError, TypeError, OverflowError):
        level = 1
    for target, providers in rules.items():
        if document.get("fields", {}).get(target, {}).get("type") != "content_list":
            continue
        if not isinstance(providers, list):
            continue
        desired = []
        owned = set(managed.get(target, []))
        for provider in providers:
            if not isinstance(provider, dict) or provider.get("field") not in document.get("fields", {}):
                continue
            pick = data.get(provider["field"])
            entry = pick if isinstance(pick, dict) and pick.get("_inline") else entries.get(
                pick.get("_ref") if isinstance(pick, dict) else "", {})
            prop = f"grants_{level}" if provider.get("by_level") else provider.get("property", "")
            ids = str(entry.get(prop, "")).split(",")
            desired.extend(x.strip() for x in ids if x.strip())
            owned.update(x.strip() for x in str(entry.get("grants_all", entry.get(prop, ""))).split(",") if x.strip())
        if target == "features":
            desired = feature_choices(document.get("id"), desired, managed, result, level)
        existing = data.get(target, [])
        if not isinstance(existing, list):
            existing = []
        manual = [item for item in existing if not isinstance(item, dict) or item.get("_inline") or item.get("_ref") not in owned]
        present = {item.get("_ref") or item.get("_customOf") for item in manual if isinstance(item, dict)}
        generated = []
        for ref in desired:
            if ref not in present:
                generated.append({"_ref": ref})
                present.add(ref)
        result[target] = manual + generated
        managed[target] = list(dict.fromkeys(desired))
    if document.get("fields", {}).get("spells", {}).get("content_type") == "spell":
        @cache
        def max_slot():
            computed = compute_values(document, result, entries)
            context = _build_context(document, {**result, **computed}, entries)
            return max([rank for rank in range(1, 10) if context.get(f"slots_{rank}_total")] +
                       [int(context.get("pact_slot_level") or 0) if context.get("pact_slots_total") else 0])

        reconcile_spells(document.get("id"), result, level, managed, max_slot)
        if document.get("id") in ("dnd-5e-2014", "dnd-5e-2024") and result.get("spells"):
            active = False
            spells = []
            for row in result["spells"]:
                per = row.get("_per") or {}
                if per.get("concentrating"):
                    spell = row if row.get("_inline") else entries.get(row.get("_ref"), {})
                    if active or not spell.get("concentration"):
                        row = {**row, "_per": {**per, "concentrating": False}}
                    else:
                        active = True
                spells.append(row)
            result["spells"] = spells
    result["_automatic_grants"] = managed
    return result


def validated_document(row: CharacterSchema) -> dict:
    """Re-validate a stored document on the way out.

    A row edited directly in the database must be no more dangerous than an
    uploaded one — the rule `UserTheme` follows for colour tokens, and it counts
    for more here because a schema carries layout markup. A document that no
    longer validates yields an empty layout rather than raising, so the sheet
    degrades to its raw fields instead of 500ing.
    """
    try:
        return validate_schema(with_class_options(row.document or {}), stored=True)
    except SchemaError:
        logger.warning("Stored schema %s failed re-validation", row.schema_id)
        return {"id": row.schema_id, "name": row.name, "fields": {}, "layout": []}


def resolved_entries(db: Session, document: dict, data: dict, user_id: str) -> dict[str, Any]:
    """Catalog entries every reference in a character points at.

    Formulas like `sum_refs(spells, 'level')` need the entries themselves, not
    just their ids. Collected in one query rather than per reference: a sheet
    with twenty spells should cost one lookup.
    """
    fields = document.get("fields") or {}
    wanted: set[str] = set()
    for name, definition in fields.items():
        if not isinstance(definition, dict):
            continue
        if definition.get("type") not in ("content_ref", "content_list"):
            continue
        value = data.get(name)
        items = value if isinstance(value, list) else [value]
        for item in items:
            if isinstance(item, dict) and not item.get("_inline"):
                entry_id = item.get("_ref")
                if isinstance(entry_id, str) and entry_id:
                    wanted.add(entry_id)

    if not wanted:
        return {}

    schema_id = document.get("id") or ""
    resolved = {
        row.entry_id: linked_entry(schema_id, row.entry_id, row.data if isinstance(row.data, dict) else {})
        for row in db.query(ContentEntry)
        .filter(ContentEntry.schema_id == schema_id)
        .filter(ContentEntry.entry_id.in_(wanted))
        .all()
    }
    # Ruleset entries resolve the same way, so a formula reading a spell's
    # level does not care whether the spell came from a pack or a table's own
    # ruleset.
    for row in (
        db.query(RulesetEntry)
        .join(Ruleset, Ruleset.id == RulesetEntry.ruleset_id)
        .filter(RulesetEntry.schema_id == schema_id)
        .filter(RulesetEntry.entry_id.in_(wanted))
        .filter(rs.readable_filter(db, user_id))
        .all()
    ):
        resolved.setdefault(row.entry_id, row.data if isinstance(row.data, dict) else {})
    return resolved
