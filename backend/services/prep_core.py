"""Shared editorial operations. No storage, transport or model credentials."""
import json
from pathlib import Path
from collections import defaultdict

from pydantic import Field
from . import prep_tasks as tasks
from .desk_protocol import Name, Link

def _instructions():
    root = Path(__file__).resolve().parents[2]
    relative = Path("frontend/src/views/table/prepInstructions.json")
    path = root / relative
    # An already running dev watcher can still have the old asset list in memory.
    # Only a local staging build may read the same checkout's canonical asset.
    if (not path.exists() and root.parent.name == "stage"
            and root.parent.parent.name == "desktop"
            and (root.name == "service" or root.name.startswith("build-"))
            and (root.parents[1] / "live.py").is_file()):
        path = root.parents[2] / relative
    return json.loads(path.read_text(encoding="utf8"))


PROMPTS = _instructions()


class Entity(tasks.Strict):
    kind: Name
    name: Name
    aliases: list[Name] = Field(default_factory=list, max_length=40)


class SceneEdit(tasks.Strict):
    id: Name
    links: list[Link] = Field(default_factory=list, max_length=200)
    branches: list[Link] = Field(default_factory=list, max_length=200)
    order: int | None = None
    global_: bool | None = Field(default=None, alias="global")


def names(readings):
    entities = {}
    for reading in readings:
        for raw in reading.get("index", []):
            item = Entity.model_validate(raw)
            prior = entities.setdefault((item.kind, item.name), item)
            prior.aliases = list(dict.fromkeys(prior.aliases + item.aliases))
    return list(entities.values())


def guide(stage, system):
    from ..routers import table
    if stage == "read":
        return table.INDEX_GUIDE.replace("只建实体索引。", "另将实体索引写入 index。") + "原文名称和别名逐字保留。"
    if stage == "review":
        grades = "直接、成功" if system == "dnd" else "直接、成功、困难成功、极难成功、大成功"
        proof = table.PROOF_GUIDE.replace("{grades}", grades).replace(
            "优先逐个检查missing列出的编号，为缺少披露条件的条目填写exposures。ref为notes中的编号。",
            "优先逐个核对 missing_disclosure 中的 ID。修正直接填写在 corrected.cards 中，未决问题放 blockers。"
        ).replace("放warnings", "放 blockers")
        return proof.replace("整合后的notes","本段 original.cards") + "\n" + PROMPTS["finalize"].replace(
            "不要修改名称、关联、分支和披露条件。仅整理现有条目，",
            "保留已有名称、关联、分支和披露条件，补全有依据的缺项。").replace(
            "仅返回修改字段，改动正文时返回完整text。不要新增或合并条目。",
            "校对漏项可补建卡片。整理后如有改动则在 corrected 返回完整段落，原条目 ID 不变。")
    if stage == "rehearse":
        return ("全书关系整理单独写入 graph，使用卡片 ID，只补充有依据的边。不同出口可通往同一地点。"
                "分支保留玩家选择、可折返路径、并行目标、插入事件与各结局的进入条件。"
                "以下指令仅限 graph。\n" + PROMPTS["skeleton"])
    return ""


def add_edge(row, field, edge):
    if edge not in row.setdefault(field, []):
        row[field].append(edge)


def organize(rows, graph):
    """Only additive edges; the model cannot overwrite card content in this pass."""
    for raw in graph:
        edit = SceneEdit.model_validate(raw)
        row = rows.get(edit.id)
        if row is None:
            raise ValueError("场景整理引用不存在的卡片")
        for field in ("links", "branches"):
            for edge in getattr(edit, field):
                if edge.to not in rows or edge.to == edit.id:
                    raise ValueError(f"{row['name']} 的关联目标无效")
                if field == "branches" and row["kind"] != "场景":
                    raise ValueError("只有场景可添加分支")
                add_edge(row, field, edge.model_dump())
        if edit.order is not None:
            if row["kind"] not in ("场景", "事件"):
                raise ValueError("仅场景与事件可以排序")
            row["order"] = edit.order
        if edit.global_ is not None:
            if row["kind"] != "事件":
                raise ValueError("仅事件可设置全局")
            row["global"] = edit.global_
    for key, row in rows.items():
        for edge in list(row.get("links", [])):
            other = rows.get(edge["to"])
            if not other:
                continue
            inverse = {("场景","包含事件","事件"): "属于场景",
                       ("事件","属于场景","场景"): "包含事件"}.get(
                           (row["kind"], edge["label"], other["kind"]))
            if inverse:
                add_edge(other, "links", dict(to=key, label=inverse))


def join_sections(left, right):
    """Concatenate only unique paragraphs within the same heading."""
    import re
    sections = defaultdict(list)
    for body in (left, right):
        for part in re.split(r"(?m)(?=^【[^】\n]+】)", body):
            header = re.match(r"^【[^】\n]+】", part)
            key = header[0] if header else ""
            content = part[len(key):].strip()
            if content and content not in sections[key]:
                sections[key].append(content)
    return "\n".join("\n".join(([k] if k else []) + v) for k,v in sections.items())


def analysis(rows):
    ids = {r["id"]:r for r in rows}
    result = []
    for row in rows:
        kind = row["kind"]
        if kind == "人物":
            absent = [label for k,label in (("identity","身份"),("appearance","外貌"),("goal","目标"))
                      if not row.get(k)]
            if absent:
                result.append(row["name"]+" · 原文如有请补齐"+"、".join(absent))
        if kind == "场景" and not row.get("branches") and len(rows) > 1:
            result.append(row["name"]+" · 核对可选行动和后续分支")
        if kind == "事件" and not row.get("global") and not any(
                ids.get(l["to"],{}).get("kind") == "场景" for l in row.get("links",[])):
            result.append(row["name"]+" · 核对所属场景或跨场景触发条件")
    return result


def resolve_templates(rows):
    """Only resolve unambiguous same-book aliases, never infer a creature by role."""
    import re
    def aliases(name):
        def key(s):
            return re.sub(r"[\s（）()]", "", s).casefold()
        base = key(name)
        english = re.search(r"[A-Za-z][A-Za-z '’-]*", name)
        return {base, key(re.sub(r"[\s（(]*[A-Za-z][A-Za-z '’-]*[）)]?$","",name)),
                key(english[0]) if english else ""} - {""}
    candidates = [(r, aliases(r["name"])) for r in rows if r["kind"]=="怪物" and r.get("numbers")]
    for row in rows:
        if not row.get("templateName"):
            continue
        wanted = aliases(row["templateName"])
        matches = [c for c,keys in candidates if keys & wanted and c.get("bookId")==row.get("bookId")]
        if len(matches) == 1:
            row["templateName"] = matches[0]["name"]


def edition(rows, reserved=()):
    """Project the human archive without losing referenced templates or private links."""
    from copy import deepcopy
    cards = deepcopy(rows)
    resolve_templates(cards)
    books = {}
    keep = set(reserved)
    for row in cards:
        for key in ("links","branches"):
            keep.update(e["to"] for e in row.get(key,[]))
        for fact in row.get("facts",[]):
            keep.update(fact.get("related",[]))
    remove = set()
    for source in cards:
        name = source["name"]
        if source["kind"]!="怪物" or not source.get("numbers"):
            continue
        users = [r for r in cards if r is not source and r.get("templateName")==name
                 and r.get("bookId")==source.get("bookId") and r.get("secret",True)]
        if not users and not source.get("templateOnly"):
            continue
        books[name] = source["numbers"]
        for row in users:
            for field in ("sources","pages"):
                for value in source.get(field,[]):
                    if value not in row.setdefault(field,[]):
                        row[field].append(value)
        if not users:
            continue
        if source.get("templateOnly") and source["id"] not in keep and not any(
                source.get(k) for k in ("links","facts","branches","disclosure","characterId","goal","appearance","identity")):
            for row in users:
                if source["text"]!=name and source["text"] not in row["text"]:
                    row["text"] += f"\n【{name}资料】\n" + source["text"]
            remove.add(source["id"])
        else:
            source.update(templateName=name,numbers="")
    return [row for row in cards if row["id"] not in remove], books
