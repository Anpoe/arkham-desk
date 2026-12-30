"""Issue only catalog references. Narration cannot supply a media path or URL."""
import re


def catalog(module, state, audio):
    def visible(entry):
        return not entry.get("secret") or (module.get("prepRoot") and entry.get("preparedPublicScene"))

    entries = {}
    scenes = []
    for entry in module.get("entries", []):
        key = entry.get("id")
        if isinstance(key, str) and key:
            entries[key] = entry if key not in entries else None
        if (state.get("scene") and entry.get("kind") == "场景" and visible(entry)
                and entry.get("name") == state["scene"]):
            scenes.append(entry)
    current = scenes[0] if len(scenes) == 1 else None
    known = {e["id"] for e in state.get("known", []) if isinstance(e, dict)
             and isinstance(e.get("id"), str) and not e.get("secret")}
    result = {}
    for kind, collection in (("image", "assets"), ("audio", "resources")):
        if kind == "audio" and not audio:
            continue
        count = 0
        for item in module.get(collection) or []:
            if not isinstance(item, dict) or not valid_id(item.get("id")):
                continue
            if kind == "image":
                if item.get("kind") == "map" and (module.get("mapVersion") or state.get("exploration")):
                    continue
                entry = entries.get(item.get("entryId")) if isinstance(item.get("entryId"), str) else None
                if (not item.get("public") or item.get("kind") not in ("map", "gallery") or not entry
                        or not visible(entry) or (entry["id"] not in known and entry is not current)):
                    continue
            elif item.get("kind") != "audio":
                continue
            count += 1
            result[f"{kind}{count}"] = item
            if count == 12:
                break
    return result


def valid_id(value):
    return (isinstance(value, str) and not value.startswith("draft-")
            and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", value))


def describe(items):
    return [{"ref": ref, "label": str(item.get("title") or "")[:80]} for ref, item in items.items()]


CHANNELS = {"show": "image", "hide": "image", "play": "audio", "stop": "audio",
            "music": "music", "stop_music": "music", "effect": "effect", "stop_effect": "effect",
            "prompt": "prompt", "stop_prompt": "prompt"}


def cue(items, response, action, ref):
    kind = CHANNELS.get(action) if isinstance(action, str) else None
    if not kind or not isinstance(ref, str) or kind in response.get("media", {}):
        return {"error": "请核对媒体动作，每类每轮只能操作一次。"}
    if action == "hide" or action == "stop" or action.startswith("stop_"):
        if ref:
            return {"error": "停止时编号应为空。"}
        value = None
    else:
        if ref not in items or not ref.startswith("image" if kind == "image" else "audio"):
            return {"error": "素材不在当前可用列表。"}
        value = items[ref]["id"]
    response.setdefault("media", {})[kind] = value
    return {"queued": True}
