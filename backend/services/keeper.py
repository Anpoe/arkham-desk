"""Private CoC scene state. Nothing in this module is a player-facing response."""
import re


def grade(value, target):
    if value == 1:
        return "大成功"
    if value == 100 or (value >= 96 and target < 50):
        return "大失败"
    if value <= target // 5:
        return "极难成功"
    if value <= target // 2:
        return "困难成功"
    return "成功" if value <= target else "失败"


def specifications(tool):
    text = {"type": "string"}
    number = {"type": "integer"}
    return (
        tool("remember_npc", "登记或更新一个 NPC。使用稳定英文编号，同名不同人须分开。"
             "已有个体只更新私有备忘，hp 和 dex 填原值。禁止记录思维过程。",
             ref=text, name=text, hp=number, dex=number, note=text),
        tool("secret_check", "后台暗骰。ref 为已登记 NPC 编号或 pc，skill 为技能名。"
             "pc 使用角色实际数值。相同个体和技能在同一行动内只掷一次。难度为 1、2、5。",
             ref=text, skill=text, target=number, difficulty=number),
        tool("begin_combat", "以敏捷降序建立战斗，名单只填参战 NPC 编号。调查员 pc 自动加入。",
             participants={"type": "array", "items": text}),
        tool("npc_damage", "确认命中后对指定 NPC 结算一次净伤害，actor 为当前行动者编号，"
             "before 为目标现有 HP。先检定再结算，不能据此修改调查员。",
             actor=text, target=text, before=number, damage=number),
        tool("combat_condition", "按已确定的战斗后果设置或解除一种状态。target 为 pc 或参战 NPC 编号。"
             "pc 的状态名对玩家公开。round 是当前轮，before 是原剩余轮数（没有填 0），"
             "rounds 是新剩余轮数，1 到 100，含当前轮，0 表示解除。不会自动调整属性或造成伤害。",
             target=text, name=text, round=number, before=number, rounds=number),
        tool("advance_combat", "当前行动已完成时推进到下一位。提供当前轮数与行动者。"
             "轮到调查员时等待玩家选择，不代替玩家行动。",
             actor=text, round=number),
        tool("end_combat", "冲突已结束时停止先攻顺序，保留所有人物状态。", round=number),
    )


INSTRUCTIONS = """
keeper 是本分支的主持私有数据。绝不在玩家叙事、线索或场景名称中透露内部编号、暗骰、未公开的敌方数值或私密备忘。
按来源登记重要 NPC，区分同名个体，记下必要的动机、承诺、知情范围和伤势；不要记录思维过程。
用 secret_check 处理隐蔽检定，只描述玩家能感知的后果。战斗时依据模块数值和角色行动使用先攻工具。
先根据 current 行动，解决该行动后再推进。涉及玩家选择或检定时停下。玩家受伤用 adjust_resource，
NPC 受伤用 npc_damage，HP 归零只表示退出行动，不能自动推断死亡。没有可靠数值时不要编造规则数据。
工具结果以最后一次成功回执为准，不能把过去的后果再次结算。
战斗状态 conditions 以参战者编号分组，各项数值是剩余轮数，进入新一轮时自动递减，战斗结束清除。
多目标命中须逐一核对伤害和状态。只使用已确认的效果和持续时间，不猜测规则数值。
"""


def integer(value, low, high):
    return type(value) is int and low <= value <= high


def label(value, size):
    return (isinstance(value, str) and value.isprintable() and value == value.strip()
            and 0 < len(value) <= size)


def error(message):
    return {"error": message}


class Encounter:
    def __init__(self, state, stats, roll, initiative=None):
        self.state = state
        self.npcs = state.setdefault("npcs", {})
        self.stats = stats
        self.roll = roll
        self.initiative = initiative
        self.changed = False
        self.advanced_player = False
        self.allies = {}
        self.conditions_changed = set()
        self.effects = []

    def act(self, name, args):
        result = self.resolve(name, args)
        if "error" not in result and name in ("combat_condition", "npc_damage"):
            self.effects.append(dict(action=name, **args))
        return result

    def resolve(self, name, args):
        if name == "remember_npc":
            ref = args["ref"]
            if (not label(ref, 40) or not re.fullmatch(r"[a-z][a-z0-9_-]*", ref) or ref == "pc" or ref.startswith("mate_")
                    or not label(args["name"], 60) or not label(args["note"], 320)
                    or not integer(args["hp"], 0, 9999) or not integer(args["dex"], 0, 999)):
                return error("请核对人物编号、姓名、HP、敏捷和备忘。")
            old = self.npcs.get(ref)
            if old and any(old[k] != args[k] for k in ("name", "hp", "dex")):
                return error("该编号已登记，请使用原姓名和当前数值。同名不同人应另取编号。")
            if not old and len(self.npcs) >= 48:
                return error("当前分支的主持人物已满。")
            self.npcs[ref] = {**(old or {}), **{k: args[k] for k in ("name", "hp", "dex", "note")}}
            self.changed = True
            return {"ref": ref, **self.npcs[ref]}
        if name == "secret_check":
            ref, skill = args["ref"], args["skill"]
            target, difficulty = args["target"], args["difficulty"]
            if (not label(ref, 40) or not label(skill, 64) or not integer(target, 0, 999)
                    or type(difficulty) is not int or difficulty not in (1, 2, 5)):
                return error("暗骰参数无效。")
            if ref == "pc":
                if self.stats.get(skill) != target:
                    return error("请使用调查员当前技能值。")
            elif ref not in self.npcs or not self.npcs[ref]["hp"]:
                return error("该人物无法行动。")
            value = self.roll(ref, skill, target, difficulty)
            if value is None:
                return error("同一暗骰不可变更条件，或本次行动暗骰过多。")
            result = grade(value, target)
            return {"grade": result, "passed": value == 1 or (
                result not in ("失败", "大失败") and value <= target // difficulty)}

        combat = self.state.get("combat")
        if name == "begin_combat":
            refs = args["participants"]
            dex = self.stats.get("敏捷", self.stats.get("DEX"))
            if combat:
                return error("已有战斗进行中。")
            if (not integer(dex, 0, 999) or not self.stats.get("HP", 1)
                    or not isinstance(refs, list) or not 1 <= len(refs) <= 24
                    or any(not label(r, 40) or r not in self.npcs or not self.npcs[r]["hp"] for r in refs)
                    or len(set(refs)) != len(refs)):
                return error("请核对调查员敏捷及可行动的参战者。")
            allies = [r for r, stats in self.allies.items() if stats.get("HP", 1)
                      and integer(stats.get("敏捷", stats.get("DEX")), 0, 999)
                      and not self.state.get("injuries", {}).get(r, {}).get("down")]
            scores = {}
            def speed(r):
                score = (dex if r == "pc" else self.allies[r].get("敏捷", self.allies[r].get("DEX"))
                         if r in self.allies else self.npcs[r]["dex"])
                scores[r] = self.initiative(r, score) if self.initiative else score
                return scores[r]
            order = sorted(["pc", *allies, *refs], key=speed, reverse=True)
            self.state["encounterNumber"] = self.state.get("encounterNumber", 0) + 1
            combat = {"round": 1, "order": order, "current": order[0], "hit": [], "id": self.state["encounterNumber"]}
            if allies:
                combat["initiative"] = scores
            self.state["combat"] = combat
        elif not combat:
            return error("当前没有进行中的战斗。")
        elif name == "npc_damage":
            ref, damage = args["target"], args["damage"]
            if (combat.get("resolved") or args["actor"] != combat["current"] or ref not in combat["order"]
                    or (args["actor"] == "pc" and self.advanced_player)
                    or ref not in self.npcs or args["actor"] in self.allies or ref in combat["hit"] or ref == args["actor"]
                    or not integer(damage, 1, 9999) or not integer(args["before"], 1, 9999)
                    or self.npcs[ref]["hp"] != args["before"]):
                return error("行动者、伤害或目标 HP 不符，或该次伤害已结算。")
            self.npcs[ref]["hp"] = max(0, args["before"] - damage)
            combat["hit"].append(ref)
            self.changed = True
            return {"target": ref, "hp": self.npcs[ref]["hp"]}
        elif not integer(args["round"], 1, 9999) or args["round"] != combat["round"]:
            return error("战斗轮数已变化。")
        elif name == "combat_condition":
            ref, title = args["target"], args["name"]
            before, rounds = args["before"], args["rounds"]
            if (ref not in combat["order"] or not label(title, 32)
                    or not integer(before, 0, 100) or not integer(rounds, 0, 100)
                    or before == rounds or (ref, title) in self.conditions_changed):
                return error("请核对参战者、状态和轮数，同一状态本次只结算一次。")
            conditions = combat.get("conditions", {})
            current = conditions.get(ref, {})
            if before != current.get(title, 0) or (not before and len(current) >= 8):
                return error("原状态已变化或状态数量已达上限。")
            if rounds:
                current[title] = rounds
                conditions[ref] = current
            else:
                del current[title]
                if not current:
                    del conditions[ref]
            combat["conditions"] = conditions
            self.conditions_changed.add((ref, title))
            self.changed = True
            return dict(target=ref, name=title, rounds=rounds)
        elif name == "end_combat":
            del self.state["combat"]
            self.changed = True
            return {"finished": True}
        else:
            current, order = combat["current"], combat["order"]
            if args["actor"] != current or (current == "pc" and self.advanced_player):
                return error("请核对当前行动者并等待玩家选择。")
            self.advanced_player |= current == "pc"
            index = order.index(current)
            for _ in order:
                index = (index + 1) % len(order)
                if not index:
                    combat["round"] += 1
                    combat.pop("reactions", None)
                    if combat.get("conditions"):
                        remaining = {who: {key: n - 1 for key, n in group.items() if n > 1}
                                     for who, group in combat["conditions"].items()}
                        combat["conditions"] = {who: group for who, group in remaining.items() if group}
                ref = order[index]
                if ref in combat.get("retired", []) or self.state.get("injuries", {}).get(ref, {}).get("down"):
                    continue
                if (self.stats.get("HP", 1) if ref == "pc" else
                        self.allies[ref].get("HP", 1) and not self.state.get("injuries", {}).get(ref, {}).get("down")
                        if ref in self.allies else self.npcs.get(ref, {}).get("hp")):
                    combat.pop("resolved", None)
                    combat.update(current=ref, hit=[])
                    break
            else:
                del self.state["combat"]
                self.changed = True
                return {"finished": True}
        self.changed = True
        return {**combat, "hit": list(combat["hit"])}
