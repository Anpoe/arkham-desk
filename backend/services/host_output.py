"""Only validated public fields may cross the hosting boundary."""
import json
import re
import unicodedata

from fastapi import HTTPException

from .desk_protocol import obj, STRING, STORY


def notes(private):
    return [private.get("summary", {}).get("text", ""),
            *(row["name"] for row in private.get("world", {}).get("prepReview", {}).values()
              if row.get("name") and "closed" not in row),
            *(row["value"] for row in private.get("memories", []) if row["view"] == "秘密"),
            *(row["oracle"][key] for row in private.get("memories", []) if "oracle" in row
              for key in ("basis", "change")),
            *(row["title"] for row in private.get("world",{}).get("plans",{}).values()
              if not row["public"] and row["status"] in ("waiting","scheduled")),
            *(npc.get("note", "") for npc in private.get("npcs", {}).values()),
            *(row.get(key, "") for row in private.get("world", {}).get("records", {}).values()
              for key in ("note", "result"))]


def reject_private_copy(reply, entries, private, previous=(), *, preview=False):
    """Prevent literal private passages from crossing via narrative or game actions."""
    def normalized(value):
        return "".join(c for c in unicodedata.normalize("NFKC", str(value)).casefold() if c.isalnum())

    def strings(value):
        if isinstance(value, str):
            yield normalized(value)
        elif isinstance(value, (list, dict)):
            for child in value.values() if isinstance(value, dict) else value:
                yield from strings(child)

    public = "".join(strings(reply))
    protected = [e.get("text", "") for e in entries if e.get("secret")]
    protected.extend(previous)
    protected.extend(notes(private))
    for passage in protected:
        text = normalized(passage)
        # A streamed chunk may end halfway through a protected passage.
        # Withhold matching prefixes before the entire passage is available.
        if preview and len(text) >= 8 and (text[:8] in public or any(
                public.endswith(text[:n]) for n in range(1, 8))):
            raise HTTPException(502, "暂缓预览")
        if len(text) >= 8 and text in public:
            raise HTTPException(502, "回应包含未公开的主持资料，已阻止展示和结算。请重试或手动主持。")


PUBLIC = obj(narration=STRING)
GUIDE = """
narration 仅填玩家能看到的叙事，dialogue 按顺序填写公开 NPC 称呼与台词，无则空数组。
memo 是用于断线恢复的滚动私密摘要，最多 800 字。合并旧摘要，整理场景、NPC 动机、玩家已知事实、
承诺、未决线索和临时裁定，标明证词和推测。引用记录编号或条目编号，人工更正优先于旧摘要。
禁止记录推理过程、暗骰数值或抄写模组。没有变化可留空，refreshSummary 为真时请重新整理。
"""


def clean(value, limit, optional=False):
    if (not isinstance(value, str) or len(value) > limit or (not optional and not value.strip())
            or any(not c.isprintable() and c not in "\r\n\t" for c in value)):
        raise ValueError
    return value.strip()


def public_prefix(raw, *, narration_only=False):
    """Read only a leading narration string and ordered public dialogue.
    Never repair the surrounding object or scan ahead into memo/tool data.
    """
    start = re.match(r'\s*\{\s*"narration"\s*:\s*(?=")', raw)
    if not start or len(raw) > 48000:
        return ""
    decoder = json.JSONDecoder()

    def read_string(pos):
        try:
            value, end = decoder.raw_decode(raw, pos)
        except json.JSONDecodeError as error:
            # Complete only an unfinished string. A trailing escape (including
            # a split Unicode escape) waits for the next transport chunk.
            if not error.msg.startswith("Unterminated string"):
                raise
            value = json.loads(raw[pos:] + '"')
            end = len(raw)
        value.encode("utf-8")
        return value, end

    try:
        narration, end = read_string(start.end())
        parts = [clean(narration, 6000, True)]
        dialogue = re.compile(r'\s*,\s*"dialogue"\s*:\s*\[\s*').match(raw, end)
        if dialogue and not narration_only:
            pos = dialogue.end()
            for index in range(12):
                line = re.compile((r'\s*,\s*' if index else '') +
                                  r'\{\s*"speaker"\s*:\s*(?=")').match(raw, pos)
                if not line:
                    break
                speaker, pos = decoder.raw_decode(raw, line.end())
                speaker = clean(speaker, 40)
                if not speaker.isprintable() or speaker.startswith("@"):
                    break
                field = re.compile(r'\s*,\s*"text"\s*:\s*(?=")').match(raw, pos)
                if not field:
                    break
                value, pos = read_string(field.end())
                value = clean(value, 600, True)
                if value:
                    parts.append(f'{speaker}：「{value}' + ('」' if raw[pos-1] == '"' else ''))
                close = re.compile(r'\s*\}').match(raw, pos)
                if not close:
                    break
                pos = close.end()
        return clean("\n\n".join(filter(None, parts)), 8000, True)
    except (ValueError, RecursionError):
        return ""


def unpack(raw, public_only=False, *, team=False):
    try:
        data = json.loads(raw)
        if not isinstance(data, dict) or data.keys() != (PUBLIC if public_only else STORY)["properties"].keys():
            raise ValueError
        text = clean(data["narration"], 6000, not public_only)
        if public_only:
            text = re.sub(r"(?m)^#{1,6}[ \t]+", "", text)
            return clean(re.sub(r"\*\*([^*\n]+)\*\*", r"\1", text), 6000), ""
        lines = data["dialogue"]
        if not isinstance(lines, list) or len(lines) > 12:
            raise ValueError
        parts = [text] if text else []
        for line in lines:
            if not isinstance(line, dict) or set(line) != {"speaker", "text"}:
                raise ValueError
            speaker = clean(line["speaker"], 40)
            if not speaker.isprintable():
                raise ValueError
            value = clean(line["text"], 600)
            if team and speaker == "@dm":
                parts.append(value)
            elif team and re.fullmatch(r"@ally[0-9]+", speaker):
                parts.append(f"{speaker}：「发言」")
            else:
                parts.append(f"{speaker}：「{value}」")
        return clean("\n\n".join(parts), 8000), clean(data["memo"], 1200, True)
    except (ValueError, TypeError, RecursionError):
        raise HTTPException(502, "主持回复格式异常，未显示或结算。请重试原行动。") from None
