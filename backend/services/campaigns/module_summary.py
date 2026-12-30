"""The same preview counts in both directions of personal campaign linking."""

from pydantic import BaseModel


class ModuleSummary(BaseModel):
    id: str
    title: str
    places: int
    scenes: int
    people: int


def module_summary(mid: str, doc: dict) -> ModuleSummary:
    if not isinstance(doc, dict) or doc.get("id") != mid:
        raise ValueError("Invalid module")
    counts = {"地点": 0, "场景": 0, "人物": 0}
    entries = doc.get("entries", [])
    if not isinstance(entries, list):
        raise ValueError("Invalid entries")
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        key, name, kind = entry.get("id"), entry.get("name"), entry.get("kind")
        if (
            isinstance(key, str)
            and 0 < len(key) <= 128
            and isinstance(name, str)
            and name.strip()
            and isinstance(kind, str)
            and kind in counts
        ):
            counts[kind] += 1
    return ModuleSummary(
        id=mid,
        title=doc.get("title") or "未命名模组",
        places=counts["地点"],
        scenes=counts["场景"],
        people=counts["人物"],
    )
