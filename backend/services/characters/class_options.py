"""Character options exposed from the installed rules catalog."""

from typing import Any

from .profile_training import with_profile_training


def with_class_options(document: dict[str, Any]) -> dict[str, Any]:
    """Add the optional-feature list to the two local D&D starter sheets."""
    if document.get("id") not in {"dnd-5e-2014", "dnd-5e-2024"}:
        return document
    fields = document.get("fields") or {}
    if "klass" not in fields or "features" not in fields:
        return document

    if "hp_max" in fields:
        fields = {
            "hp_max_temp": {"type": "number", "label": "临时上限", "min": 0},
            **fields,
        }

    content_types = document.get("content_types") or {}
    rule = {
        "label": "Rule",
        "label_plural": "Rules",
        "identity_field": "name",
        "sort_default": ["name"],
        "search_fields": ["name", "description"],
        "filter_fields": ["category", "source_book"],
        "fields": {
            "name": {"type": "text", "label": "Name"},
            "category": {"type": "text", "label": "Category"},
            "description": {"type": "textarea", "label": "Description"},
            "source_book": {"type": "text", "label": "Source book"},
        },
    }
    optional_features = {
        "type": "content_list",
        "label": "Optional features",
        "content_type": "rule",
        "allow_freeform": True,
        "catalog_filters": {"category": "optionalfeature"},
    }
    return with_profile_training(
        {
            **document,
            "content_types": {"rule": rule, **content_types},
            "fields": {"optional_features": optional_features, **fields},
        }
    )
