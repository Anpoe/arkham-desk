"""Branch-local ongoing effects and item transfers, validated before publication."""
from .keeper import error, integer, label


def specs(tool):
    num, word = {"type": "integer"}, {"type": "string"}
    return (
        tool("move_loot", "按 party 编号转交物品。pool 是公共池，new 仅能向池发放新战利品。"
             "before 填来源数量（new 填0）。同名物品每轮只走一种结算方式。",
             source=word, destination=word, item=word, before=num, amount=num),
        tool("ongoing_effect", "按已确定的规则给主角设置或结束持续状态。剩余行动数 actions，"
             "-1 持续到解除，0 解除。每次后续剧情行动结束自动应用 delta，检定和场外提问不计。"
             "stat 仅 HP、MP、SAN、幸运。无数值效果时 stat 空且 delta 为0。before 填原剩余数，无则0。",
             name=word, before=num, actions=num, stat=word, delta=num),
    )


class Party:
    def __init__(self, state, reply):
        self.reply = reply
        self.bags = {"pool": list(state.get("loot", []))}
        self.names = {"pool": "公共战利品", "new": "新战利品"}
        self.members = []
        for i, actor in enumerate(state["actors"]):
            ref = "pc" if not i else f"ally{i}"
            self.bags[ref] = list(actor.get("items", []))
            self.names[ref] = actor.get("name") or ref
            self.members.append(dict(ref=ref, name=self.names[ref], items=self.bags[ref]))
        self.effects = [dict(e) for e in state["actors"][0].get("hostEffects", [])]
        self.changed = set()

    def move(self, source, destination, item, before, amount):
        moves = self.reply.get("transfers", [])
        if (not label(item, 80) or item.strip() != item or not label(source, 12)
                or not label(destination, 12) or destination not in self.bags or source == destination
                or not integer(amount, 1, 100) or not integer(before, 0, 10000) or len(moves) >= 16
                or any(op["item"] == item for op in self.reply.get("inventory", []))
                or any(op["item"] == item and op["source"] == source and op["destination"] == destination
                       for op in moves)):
            return error("请核对物品、来源、接收者或重复结算。")
        if source == "new":
            if destination != "pool" or before:
                return error("新物品只能先进入公共池。")
        else:
            if source not in self.bags or self.bags[source].count(item) != before or before < amount:
                return error("来源数量不符。")
            for _ in range(amount):
                self.bags[source].remove(item)
        self.bags[destination].extend([item] * amount)
        self.reply.setdefault("transfers", []).append(dict(source=source, destination=destination,
                                                           item=item, amount=amount, before=before))
        self.reply.setdefault("log", []).append(
            f"{self.names[source]} → {self.names[destination]} · {item} × {amount}")
        return {"remaining": before - amount if source != "new" else 0,
                "receivedTotal": self.bags[destination].count(item)}

    def effect(self, name, before, actions, stat, delta):
        old = next((e for e in self.effects if e["name"] == name), None)
        if (not label(name, 32) or name in self.changed or not integer(actions, -1, 999)
                or not integer(before, -1, 999) or before != (old["actions"] if old else 0)
                or not integer(delta, -100, 100) or (delta and stat not in ("HP", "MP", "SAN", "幸运"))
                or (not delta and stat != "") or (not old and (not actions or len(self.effects) >= 12))):
            return error("请核对状态名称、原持续时间和每次效果。")
        if old:
            self.effects.remove(old)
        if actions:
            self.effects.append(dict(name=name, actions=actions, stat=stat, delta=delta))
        self.changed.add(name)
        self.reply["effects"] = self.effects
        self.reply.setdefault("log", []).append(f"状态 · {name} · " + (
            "持续" if actions < 0 else f"剩余 {actions} 次行动" if actions else "已解除"))
        return {"actions": actions}

    def tick(self, stats, limits):
        if not self.effects:
            return
        remaining = []
        for e in self.effects:
            if e["name"] in self.changed:
                remaining.append(e)
                continue
            key, delta = e["stat"], e["delta"]
            if delta and key in limits and key in stats and integer(delta, -100, 100):
                change = self.reply.setdefault("resources", {}).setdefault(
                    key, dict(before=stats[key], after=stats[key]))
                value = change["after"]
                change["after"] = max(0, min(limits[key], value + delta))
                self.reply.setdefault("log", []).append(f'{e["name"]} · {key} {change["after"] - value:+}')
            if e["actions"] > 0:
                e["actions"] -= 1
            if e["actions"]:
                remaining.append(e)
            else:
                self.reply.setdefault("log", []).append(f'{e["name"]} · 已结束')
        self.reply["effects"] = remaining
