"""Content catalog endpoints.

The catalog is **server-wide content described by a per-user schema**: packs are
installed once by an admin, but which content types exist, what shape their
entries have, and how they are sorted and filtered all come from the calling
user's own copy of the sheet. Two people may have different versions of a schema
installed, and each should browse what their copy declares.

Reading the catalog needs only an account. Installing packs is an admin action
and lives with the rest of maintenance; nothing here writes.
"""
import logging
import json
from hashlib import sha256
from typing import Optional

from fastapi import Depends, HTTPException, Query, Request
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from ...auth import CurrentUser, get_current_user, require_admin
from ...config import get_db
from ...models import ContentEntry, ContentPack, Ruleset, RulesetEntry
from ...services.characters import packs as pack_service
from ...services.characters import rulesets as rs
from ...services.characters.user_schemas import catalog_document
from ...services.characters import catalog_query as helpers
from ...services.characters.catalog_query import CatalogRow
from ...services.characters.optional_catalog import optional_catalog
from ...services.characters.profile_training import LINKS, PICKER_FIELDS, SHEET_IDS, linked_entry

logger = logging.getLogger("grimoire.content")


def _catalog_rows(
    db: Session, user_id: str, schema_id: str, content_type: str, *, include_rulesets: bool
) -> list[CatalogRow]:
    """Every entry of one type this user can see, packs and rulesets together."""
    rows = [
        CatalogRow(
            id=row.id,
            entry_id=row.entry_id,
            source=row.source,
            name=row.name,
            data=linked_entry(schema_id, row.entry_id, row.data if isinstance(row.data, dict) else {}),
            content_type=row.content_type,
        )
        for row in db.query(ContentEntry)
        .filter_by(schema_id=schema_id, content_type=content_type)
        .all()
    ]
    if not include_rulesets:
        return rows

    ruleset_rows = (
        db.query(RulesetEntry, Ruleset)
        .join(Ruleset, Ruleset.id == RulesetEntry.ruleset_id)
        .filter(RulesetEntry.schema_id == schema_id)
        .filter(RulesetEntry.content_type == content_type)
        .filter(rs.readable_filter(db, user_id))
        .all()
    )

    rows.extend(
        CatalogRow(
            id=entry.id,
            entry_id=entry.entry_id,
            source="ruleset",
            name=entry.name,
            data=entry.data if isinstance(entry.data, dict) else {},
            content_type=entry.content_type,
            ruleset=True,
            owner_name=ruleset.name,
            row_id=entry.id,
            ruleset_id=ruleset.id,
            ruleset_name=ruleset.name,
        )
        for entry, ruleset in ruleset_rows
    )
    return rows


def list_packs(
    schema_id: Optional[str] = None,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Every installed content pack, with its licence and credit."""
    # Installed means on disk: a pack whose directory was removed by hand is
    # dropped here rather than listed until the next restart.
    pack_service.prune_removed_packs(db)
    query = db.query(ContentPack)
    if schema_id:
        query = query.filter_by(schema_id=schema_id)
    packs = query.order_by(ContentPack.name).all()
    return {
        "packs": [
            {
                "pack_id": pack.pack_id,
                "schema_id": pack.schema_id,
                "name": pack.name,
                "version": pack.version or "",
                "description": pack.description or "",
                "license": pack.license or "",
                "license_url": pack.license_url or "",
                "attribution": pack.attribution or "",
                "source_url": pack.source_url or "",
                "entry_count": pack.entry_count or 0,
            }
            for pack in packs
        ]
    }


def term_index(
    schema_id: str,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Names and feature scope only. Fetch the full text when a reader opens a reference."""
    document = catalog_document(db, current_user.id, schema_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Schema not found")
    types = document.get("content_types") or {}

    def columns(model):
        # Do not load long descriptions for unique, unscoped names.
        duplicated = func.count().over(partition_by=(model.name, model.content_type)) > 1
        scoped = model.content_type.in_(("feature", "trait", "rule"))
        return (model.name, model.content_type, model.entry_id,
                case((duplicated | scoped, model.data)).label("data"))

    def term(row):
        name, kind, key, raw = row
        data = raw if isinstance(raw, dict) else {}
        tags = data.get("_tags") or []
        info = {
            "book": tags[0] if isinstance(tags, list) and tags else None,
            "source": data.get("source_book"),
            "legacy": "旧版兼容" in tags if isinstance(tags, list) else False,
            "race": data.get("race") or data.get("species"),
            "category": data.get("category") if kind == "rule" else None,
        }
        if kind == "feature":
            info.update(klass=data.get("class"), level=data.get("level"),
                        subclass=data.get("subclass") or LINKS.get(key, {}).get("_subclass"))
        return name, kind, key, {k: v for k, v in info.items() if v}

    rows = db.query(*columns(ContentEntry)).filter(
        ContentEntry.schema_id == schema_id, ContentEntry.content_type.in_(types.keys())
    )
    custom = (
        db.query(*columns(RulesetEntry))
        .join(Ruleset, Ruleset.id == RulesetEntry.ruleset_id)
        .filter(RulesetEntry.schema_id == schema_id, RulesetEntry.content_type.in_(types.keys()))
        .filter(rs.readable_filter(db, current_user.id))
    )
    # Only compare duplicate names. Source notes are not part of the rule text.
    records = [*rows, *custom]
    seen = {}
    terms = []
    for row in records:
        name, kind, key, info = term(row)
        previous = seen.get((name, kind))
        if previous is not None:
            for candidate, metadata in ((previous[0], previous[1]), (row, info)):
                if "equivalent" in metadata or not isinstance(candidate.data, dict):
                    continue
                values = {k: v for k, v in candidate.data.items() if k not in ("source_book", "_tags")}
                if not values.get("description"):
                    continue
                values["description"] = "\n".join(
                    line for line in str(values["description"]).splitlines()
                    if not line.startswith(("出处　", "翻译　"))
                ).strip()
                if values["description"]:
                    canonical = json.dumps(values, sort_keys=True, ensure_ascii=False)
                    metadata["equivalent"] = sha256(canonical.encode()).hexdigest()[:16]
        else:
            seen[name, kind] = row, info
        terms.append((name, kind, key, info))
    return {"types": types, "terms": terms}


def list_content_types(
    schema_id: str,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The content types this user's copy of a schema declares."""
    document = catalog_document(db, current_user.id, schema_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Schema not found")

    content_types = document.get("content_types") or {}

    # One grouped count rather than a query per declared type.
    counts: dict[str, int] = {}
    for (name,) in db.query(ContentEntry.content_type).filter_by(schema_id=schema_id).all():
        counts[name] = counts.get(name, 0) + 1

    return {
        "content_types": [
            {
                "name": name,
                "label": definition.get("label", name),
                "label_plural": definition.get("label_plural", ""),
                "icon": definition.get("icon", ""),
                "identity_field": definition.get("identity_field", "name"),
                "sort_default": definition.get("sort_default", []),
                "search_fields": definition.get("search_fields", []),
                "filter_fields": definition.get("filter_fields", []),
                "filter_depends": definition.get("filter_depends", {}),
                "compact_display": definition.get("compact_display", ""),
                "fields": definition.get("fields", {}),
                "entry_count": counts.get(name, 0),
            }
            for name, definition in sorted(content_types.items())
        ]
    }


def browse_content(
    request: Request,
    schema_id: str,
    content_type: str,
    search: str = "",
    sort: str = "",
    page: int = 1,
    page_size: int = helpers.DEFAULT_PAGE_SIZE,
    include_rulesets: bool = True,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Browse one content type: search, filter, sort, paginate.

    Filters arrive as `filter[field]=value` query parameters, which is why this
    handler takes the raw request — FastAPI cannot express that bracketed shape
    as a typed parameter.
    """
    document = catalog_document(db, current_user.id, schema_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Schema not found")

    content_types = document.get("content_types") or {}
    definition = content_types.get(content_type)
    if definition is None:
        raise HTTPException(
            status_code=404, detail=f"This schema declares no content type {content_type!r}"
        )

    entries = _catalog_rows(
        db, current_user.id, schema_id, content_type, include_rulesets=include_rulesets
    )

    filters = {
        key[7:-1]: value
        for key, value in request.query_params.items()
        if key.startswith("filter[") and key.endswith("]") and value
    }
    fields = definition.get("filter_fields", [])
    if schema_id in SHEET_IDS and content_type in PICKER_FIELDS:
        fields = list(dict.fromkeys([*PICKER_FIELDS[content_type], *fields]))
    depends = definition.get("filter_depends", {})
    entries, facets = optional_catalog(schema_id, content_type, entries, filters)
    if facets is None:
        facets = helpers.narrowed_facets(entries, fields, filters, depends)
    without_parent = helpers.unparented_values(entries, depends)
    if filters:
        entries = [
            entry
            for entry in entries
            if helpers.matches_filters(entry.data or {}, filters)
        ]

    if search.strip():
        ranked = helpers.search_entry_ids(db, schema_id, content_type, search)
        order = {row_id: index for index, row_id in enumerate(ranked)}
        # The FTS index covers pack content; ruleset content is matched here on the
        # same terms rather than being indexed, because it changes on every
        # edit and the per-user set is small.
        definition_fields = definition.get("search_fields") or []
        matched = [
            entry
            for entry in entries
            if entry.id in order
            or (entry.ruleset and helpers.matches_text(entry, search, definition_fields))
        ]
        matched.sort(key=lambda entry: (order.get(entry.id, len(order)), helpers.tie_break(entry)))
        entries = matched
    else:
        sort_fields = (
            [field.strip() for field in sort.split(",") if field.strip()]
            if sort
            else definition.get("sort_default", [])
        )
        entries = helpers.sort_entries(entries, sort_fields)

    total = len(entries)
    size = max(1, min(page_size, helpers.MAX_PAGE_SIZE))
    current = max(1, page)
    window = entries[(current - 1) * size : current * size]

    return {
        "entries": [helpers.serialize_entry(entry, definition) for entry in window],
        "total": total,
        "page": current,
        "page_size": size,
        "filters_available": facets,
        "filters_without_parent": without_parent,
    }


def get_entry(
    schema_id: str,
    content_type: str,
    entry_id: str,
    source: Optional[str] = None,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """One catalog entry in full."""
    document = catalog_document(db, current_user.id, schema_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Schema not found")

    query = db.query(ContentEntry).filter_by(
        schema_id=schema_id, content_type=content_type, entry_id=entry_id
    )
    if source:
        query = query.filter_by(source=source)
    entry = query.first()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")

    definition = (document.get("content_types") or {}).get(content_type) or {}
    return helpers.serialize_entry(entry, definition)


def resolve_entries(
    schema_id: str,
    ids: str = Query("", description="Comma-separated entry ids"),
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Resolve many references at once, for rendering a sheet.

    A sheet with twenty referenced spells must not make twenty requests. Ids
    that no installed pack provides come back marked `missing` rather than being
    omitted, so the sheet can say "this entry is not installed" instead of
    silently dropping something the player chose.
    """
    wanted = [item.strip() for item in ids.split(",") if item.strip()]
    if not wanted:
        return {"entries": {}}

    capped = wanted[: helpers.MAX_PAGE_SIZE]
    rows = (
        db.query(ContentEntry)
        .filter(ContentEntry.schema_id == schema_id)
        .filter(ContentEntry.entry_id.in_(capped))
        .all()
    )
    found = {
        row.entry_id: {
            "entry_id": row.entry_id,
            "source": row.source,
            "name": row.name,
            "content_type": row.content_type,
            "data": linked_entry(schema_id, row.entry_id, row.data if isinstance(row.data, dict) else {}),
            "missing": False,
        }
        for row in rows
    }

    # Ruleset entries resolve too, or a sheet built on a table's own spell
    # would show it as missing. Readable rulesets only, by the shared filter.
    for row in (
        db.query(RulesetEntry)
        .join(Ruleset, Ruleset.id == RulesetEntry.ruleset_id)
        .filter(RulesetEntry.schema_id == schema_id)
        .filter(RulesetEntry.entry_id.in_(capped))
        .filter(rs.readable_filter(db, current_user.id))
        .all()
    ):
        found.setdefault(
            row.entry_id,
            {
                "entry_id": row.entry_id,
                "source": "ruleset",
                "name": row.name,
                "content_type": row.content_type,
                "data": row.data if isinstance(row.data, dict) else {},
                "missing": False,
            },
        )
    for entry_id in wanted:
        found.setdefault(
            entry_id,
            {
                "entry_id": entry_id,
                "source": None,
                "name": entry_id,
                "content_type": "",
                "data": {},
                "missing": True,
            },
        )
    return {"entries": found}


def reload_packs(
    current_user: CurrentUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Re-read every content pack from disk.

    Packs load at startup and on rescan, but an admin who has just dropped a
    directory in should not have to restart to see it. The directory is the
    source of truth, so this is a re-read rather than a merge: a pack whose
    files changed is replaced, and one whose directory is gone loses its rows.
    """
    try:
        loaded = pack_service.sync_packs(db)
    except Exception as exc:  # a bad pack must not 500 the admin page
        logger.exception("Content pack reload failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "packs": [
            {
                "pack_id": pack.pack_id,
                "schema_id": pack.schema_id,
                "name": pack.name,
                "version": pack.version or "",
                "description": pack.description or "",
                "license": pack.license or "",
                "license_url": pack.license_url or "",
                "attribution": pack.attribution or "",
                "source_url": pack.source_url or "",
                "entry_count": pack.entry_count or 0,
            }
            for pack in loaded
        ]
    }
