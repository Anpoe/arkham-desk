"""Public, individually tracked props. Ordinary stackable items stay in Party.bags."""

from uuid import uuid4
from collections.abc import Callable

from .prop_actions import art_ref, kind_of
from .keeper import error, label


# Limit only the model's page, never the saved inventory.
PAGE_SIZE = 12


def specs(tool: Callable) -> tuple[dict, ...]:
    word = {"type": "string"}
    return (
        tool(
            "find_props",
            "查询公开道具。query 按名称、外观或编号检索，空串列出全部。offset 从 0 开始，按 next 翻页。",
            query=word,
            offset={"type": "integer"},
        ),
        tool(
            "grant_prop",
            "发放一件需单独追踪的公开道具。destination 填 party 编号，"
            "description 只写区分同名道具的公开外观短语（最多24字），image 填当前公开 image 编号或空串。不要再用 inventory 发放。",
            destination=word,
            name=word,
            description=word,
            image=word,
        ),
        tool(
            "transfer_prop",
            "按 props 中的唯一编号 id 转交一件道具。source 和 destination 填 party 编号。"
            "不能凭同名猜测，无法区分时先询问玩家。",
            id=word,
            source=word,
            destination=word,
        ),
    )


class Props:
    def __init__(self, state: dict, reply: dict) -> None:
        self.reply = reply
        actors = state["actors"]
        ids = [a.get("id") for a in actors]
        self.owners = {
            ("pc" if not i else f"ally{i}"): key
            for i, key in enumerate(ids)
            if label(key, 128) and ids.count(key) == 1
        }
        self.names = {
            key: a.get("name") or key for key, a in zip(ids, actors) if isinstance(key, str)
        }
        self.rows = state.get("props", [])
        self.valid = isinstance(self.rows, list)
        self.public: list[dict] = []
        if not self.valid:
            return
        refs = {v: k for k, v in self.owners.items()}
        for row in self.rows:
            if (
                isinstance(row, dict)
                and label(row.get("id"), 64)
                and label(row.get("name"), 80)
                and label(row.get("origin"), 128)
                and label(row.get("description"), 24)
                and label(row.get("owner"), 128)
                and row["owner"] in refs
                and row.get("template") == "item-v1"
            ):
                self.public.append(
                    dict(
                        id=row["id"],
                        name=row["name"],
                        description=row["description"],
                        holder=refs[row["owner"]],
                        kind=kind_of(row),
                    )
                )

    def lookup(self, key: str) -> dict | None:
        if not self.valid or not label(key, 64) or len(self.public) != len(self.rows):
            return None
        rows = [r for r in self.rows if r["id"] == key]
        return rows[0] if len(rows) == 1 else None

    def find(self, query: str, offset: int) -> dict:
        if not isinstance(query, str) or len(query) > 128 or type(offset) is not int or offset < 0:
            return error("请核对查询词与起点。")
        needle = query.strip().casefold()
        matches = (
            [
                row
                for row in self.public
                if any(needle in row[k].casefold() for k in ("name", "description", "id"))
            ]
            if needle
            else self.public
        )
        end = offset + PAGE_SIZE
        return dict(
            items=matches[offset:end], total=len(matches), next=end if end < len(matches) else None
        )

    def act(self, action: str, args: dict, media: dict) -> dict:
        destination = args["destination"]
        changes = self.reply.get("propChanges", [])
        if (
            not label(destination, 12)
            or destination not in self.owners
            or not self.valid
            or len(self.rows) != len(self.public)
            or len({p["id"] for p in self.public}) != len(self.public)
        ):
            return error("请核对道具记录或接收者。")
        owner = self.owners[destination]
        prop: dict | None
        if action == "grant_prop":
            name, description, image = args["name"], args["description"], args["image"]
            if (
                not label(name, 80)
                or not label(description, 24)
                or not isinstance(image, str)
                or any(
                    c.get("grant", {}).get("name") == name
                    and c["grant"]["owner"] == owner
                    and c["grant"]["description"] == description
                    for c in changes
                )
            ):
                return error("请核对道具名称、公开描述或重复发放。")
            prop = dict(
                id=uuid4().hex,
                owner=owner,
                name=name,
                description=description,
                template="item-v1",
                origin=self.reply["event"],
            )
            if image:
                prop["art"] = art_ref(media, image)
                if not prop["art"]:
                    return error("请选用有版本的公开图片或留空使用文字。")
            change = dict(grant=prop)
            message = f"{self.names[owner]} 获得 · {name}"
        elif action == "transfer_prop":
            source, key = args["source"], args["id"]
            prop = next((p for p in self.public if p["id"] == key), None)
            if (
                not prop
                or prop["holder"] != source
                or source == destination
                or any(c.get("id") == key for c in changes)
            ):
                return error("道具归属不符或本轮已经转交。")
            change = dict(id=key, before=self.owners[source], owner=owner)
            message = f"{self.names[self.owners[source]]} → {self.names[owner]} · {prop['name']}"
        else:
            return error("不支持的道具操作。")
        self.reply.setdefault("propChanges", []).append(change)
        self.reply.setdefault("log", []).append(message)
        return dict(id=prop["id"], holder=destination)
