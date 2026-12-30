"""Resolve a declared exchange against the bound player roll and journaled NPC/damage dice."""
import re

from fastapi import HTTPException

from . import host_checks
from .keeper import error, grade, integer, label


def specs(tool, system):
    word, num, flag = {"type": "string"}, {"type": "integer"}, {"type": "boolean"}
    edge = dict(type="integer", minimum=-1, maximum=1)
    if system == "dnd":
        return (
            tool("d20_check", "主角属性、熟练、豁免或攻击。skill 为属性，按卡片确认熟练，已有豁免总值不重复加。"
                 "edge 为优势1、劣势-1或0。hidden 仅用于暗骰。战斗攻击走 weapon_attack。",
                 skill=word, mode=dict(type="string", enum=["属性检定", "豁免", "攻击"]),
                 difficulty=num, proficient=flag, edge=edge, hidden=flag),
            tool("weapon_attack", "D&D 5e 武器攻击。enemy 填参战 NPC 编号，按当前先攻决定攻击方。"
                 "pc 攻击填属性、是否熟练、敌人 AC；NPC 攻击填敌方命中加值，目标 AC 自动读取。"
                 "damage 填完整伤害式如 1d8+3。mitigation 为目标的已知减免。edge 为攻击优劣势。",
                 enemy=word, skill=word, proficient=flag, ac=num, bonus=num, damage=word, edge=edge,
                 mitigation=dict(type="string", enum=["正常", "抗性", "易伤", "免疫"])),
        )
    return (tool("combat_exchange", "CoC 主角和一个参战敌人交锋，由先攻确定攻击者。先等玩家明确选反应。"
                 "skill 为玩家卡片上的攻击、闪避或反击技能，npcSkill 是对应敌方技能值。双方 damage 填武器骰式，"
                 "db 填伤害加值骰式或整数。不使用填0。pierce 指穿刺。armor 填各自护甲，npcCon 是体质。"
                 "edge 填玩家奖励或惩罚骰有符号个数。射击用直击，difficulty 填攻击难度1、2、5。",
                 enemy=word, skill=word, npcSkill=num, npcCon=num, edge=num, difficulty=num,
                 response=dict(type="string", enum=["闪避", "反击", "直击"]),
                 pcDamage=word, npcDamage=word, pcDb=word, npcDb=word,
                 pcPierce=flag, npcPierce=flag, pcArmor=num, npcArmor=num),)


def formula(value):
    if not isinstance(value, str) or len(value) > 36:
        raise ValueError
    parts = re.findall(r"[+-]?(?:[0-9]{0,2}d[0-9]{1,3}|[0-9]{1,3})", value.lower())
    if not parts or "".join(parts) != value.lower() or len(parts) > 5:
        raise ValueError
    pool, bonus = [], 0
    for index, part in enumerate(parts):
        if index and part[0] not in "+-":
            raise ValueError
        if "d" in part:
            count, sides = part.lstrip("+").split("d")
            if not 1 <= int(count or 1) <= 20 or not 2 <= int(sides) <= 100:
                raise ValueError
            pool.extend([int(sides)] * int(count or 1))
        else:
            bonus += int(part)
    if len(pool) > 20 or abs(bonus) > 500:
        raise ValueError
    return pool, bonus


def rank(value, skill):
    return {"成功": 1, "困难成功": 2, "极难成功": 3, "大成功": 4}.get(grade(value, skill), 0)


class Battle:
    def __init__(self, encounter, reply, journal, system, limits):
        self.fight = encounter
        self.state = encounter.state
        self.reply = reply
        self.journal = journal
        self.dnd = system == "dnd"
        self.limits = limits
        self.stats = encounter.stats
        self.hero = "pc"
        self.prefix = "check"
        self.results = []
        self.acted = set()
        self.cared = set()

    def care(self, ref, action):
        if not label(ref, 40) or ref in self.cared:
            return error("每名伤员本次只能处理一次。")
        pc = ref == self.hero
        target = self.stats if pc else self.fight.npcs.get(ref)
        injury = self.state.get("injuries", {}).get(ref)
        if not target or not injury or injury.get("down") == "死亡":
            return error("没有可处理的伤情。")
        hp = self.reply.get("resources", {}).get("HP", {}).get("after", target.get("HP")) if pc else target["hp"]
        down = injury.get("down")
        if action == "save" and down == "濒死" and not hp:
            combat = self.state.get("combat")
            if combat:
                stamp = [combat.get("id"), combat["round"]]
                if injury.get("lastSave") == stamp:
                    return error("本轮已进行了濒死检定。")
                injury["lastSave"] = stamp
            if self.dnd:
                roll = self.die("death:" + ref, 20)
                if roll == 20:
                    if pc:
                        self.reply.setdefault("resources", {})["HP"] = dict(before=0, after=1)
                        target["HP"] = 1
                    else:
                        target["hp"] = 1
                    injury.clear()
                else:
                    key = "successes" if roll >= 10 else "failures"
                    injury[key] = injury.get(key, 0) + (2 if roll == 1 else 1)
                    if injury[key] >= 3:
                        injury["down"] = "稳定" if key == "successes" else "死亡"
            else:
                con = target.get("体质", target.get("CON")) if pc else injury.get("con")
                if not integer(con, 1, 999):
                    injury.pop("lastSave", None)
                    return error("需先核对体质。")
                if not rank(self.die("dying:" + ref, 100, con), con):
                    injury["down"] = "死亡"
        elif action == "stabilize" and down == "濒死":
            injury.clear()
            injury["down"] = "稳定"
            if not self.dnd:
                injury["major"] = True
        elif action == "wake" and hp and down:
            injury.clear()
            if not self.dnd and down != "昏迷":
                injury["major"] = True
        elif action == "recover" and hp and not down and injury.get("major"):
            maximum = target.get("HP上限", self.limits["HP"]) if pc else target.get("maxHp", hp)
            if hp * 2 < maximum:
                return error("尚未恢复到生命上限的一半。")
            injury.clear()
        else:
            return error("当前状态不允许该处理，请先核对救治或恢复条件。")
        self.cared.add(ref)
        self.fight.changed = True
        status = injury.get("down") or ("重伤" if injury.get("major") else "")
        if pc:
            self.reply["injury"] = status
            progress = (f' · 成功 {injury.get("successes", 0)} / 失败 {injury.get("failures", 0)}'
                        if self.dnd and status == "濒死" else "")
            self.reply.setdefault("log", []).append("伤情 · " + (status or "恢复行动") + progress)
        return {"status": status or "恢复行动"}

    def die(self, slot, sides, key=""):
        value = self.journal.roll("@" + self.prefix, slot, sides, key, sides)
        if value is None:
            raise HTTPException(409, "本次行动的骰子条件变化或数量过多，未重复投掷。")
        return value

    def d20(self, skill, difficulty, mode, proficient, edge, hidden):
        check = host_checks.request("dnd", self.stats, skill, difficulty, edge, mode, proficient)
        if not check or type(hidden) is not bool:
            return error("属性、熟练、豁免或难度无法从卡片确认。")
        if not hidden:
            self.reply["check"] = check
            return check
        key = [difficulty, mode, proficient, edge, check["modifier"]]
        values = [self.die(skill + str(i), 20, key) for i in range(1 + abs(edge))]
        n = min(values) if edge < 0 else max(values)
        passed = n + check["modifier"] >= difficulty
        if mode == "攻击":
            passed = n == 20 or (n != 1 and passed)
        return dict(passed=passed, critical=mode == "攻击" and n == 20)

    def declare(self, **args):
        combat = self.state.get("combat")
        enemy = args["enemy"]
        if not combat or not label(enemy, 40) or enemy not in self.fight.npcs or enemy not in combat["order"]:
            return error("请先登记对手并开始战斗。")
        player = combat["current"] == self.hero
        npc = self.fight.npcs[enemy]
        if (not player and combat["current"] != enemy or combat.get("resolved") or combat["hit"]
                or player and self.hero == "pc" and self.fight.advanced_player or not npc["hp"]
                or not integer(self.stats.get("HP"), 1, 9999)
                or combat["current"] in self.acted
                or ("HP" in self.reply.get("resources", {}) and not self.results)):
            return error("请核对先攻、存活、HP 和行动是否已经结算。")
        if any(self.state.get("injuries", {}).get(ref, {}).get("down") for ref in (self.hero, enemy)):
            return error("倒地角色不能参加这次交锋。")
        spatial = {}
        if getattr(self.fight,"seat",None):
            from .battle_actions import weapon
            if failure := weapon(self.fight.seat,self.hero,enemy,spatial):
                return failure
        try:
            if self.dnd:
                formula(args["damage"])
                if (not integer(args["bonus"], -20, 50) or not integer(args["edge"], -1, 1)
                        or args["mitigation"] not in ("正常", "抗性", "易伤", "免疫")
                        or not integer(args["ac"] if player else self.stats.get("AC"), 1, 40)):
                    raise ValueError
                check = host_checks.request("dnd", self.stats, args["skill"], args["ac"] + spatial.get("cover",0),
                                            args["edge"], "攻击", args["proficient"]) if player else None
                needs_roll = player
            else:
                for key in ("pcDamage", "npcDamage", "pcDb", "npcDb"):
                    formula(args[key])
                if (not integer(args["npcSkill"], 0, 999) or not integer(args["npcCon"], 0, 999)
                        or args["response"] not in ("闪避", "反击", "直击")
                        or not integer(args["difficulty"], 1, 5) or args["difficulty"] not in (1, 2, 5)
                        or any(type(args[k]) is not bool for k in ("pcPierce", "npcPierce"))
                        or any(not integer(args[k], 0, 999) for k in ("pcArmor", "npcArmor"))):
                    raise ValueError
                needs_roll = player or args["response"] != "直击"
                if not player and args["response"] == "闪避" and args["skill"] not in ("闪避", "Dodge"):
                    raise ValueError
                check = host_checks.request("coc", self.stats, args["skill"],
                                            args["difficulty"] if player else 1, args["edge"])
        except (ValueError, TypeError):
            return error("请核对武器骰式、护甲、技能及反应。")
        order = dict(**spatial,args=args, actor=combat["current"], round=combat["round"],
                     before=self.stats["HP"], ac=self.stats.get("AC"), npcHp=npc["hp"])
        if needs_roll:
            if not check:
                return error("请核对角色卡的攻击或反应技能。")
            self.reply["check"] = check
            self.state["exchange"] = order
            self.fight.changed = True
            return {"waiting": check}
        return self.resolve(order, None)

    def damage(self, expression, slot, times=1, maximum=False):
        pool, bonus = formula(expression)
        values = [s if maximum else self.die(slot + str(i), s) for i, s in enumerate(pool * times)]
        self.trace.extend(values)
        return sum(values) + bonus

    def resolve(self, order, check):
        a = order["args"]
        enemy = a["enemy"]
        npc = self.fight.npcs[enemy]
        combat = self.state["combat"]
        player = order["actor"] == self.hero
        if (order["before"] != self.stats.get("HP") or order["ac"] != self.stats.get("AC")
                or order["npcHp"] != npc["hp"] or order["round"] != combat["round"]
                or order["actor"] != combat["current"] or combat.get("resolved")):
            raise HTTPException(409, "交锋期间角色或先攻已变化，请放弃旧检定。")
        self.prefix = f'battle-{combat["round"]}-{combat["current"]}-{enemy}'
        if "shot" in order and getattr(self.fight,"seat",None):
            self.fight.seat.shot = order["shot"]
        self.acted.add(combat["current"])
        self.trace = []
        combat["resolved"] = True
        self.fight.changed = True
        counter = False
        armor = 0
        if self.dnd:
            if player:
                hit, critical = check["passed"], check["outcome"] == "重击"
            else:
                rolls = [self.die(f"hit{i}", 20) for i in range(1 + abs(a["edge"]))]
                n = min(rolls) if a["edge"] < 0 else max(rolls)
                critical = n == 20
                hit = critical or (n != 1 and n + a["bonus"] >= self.stats["AC"] + order.get("cover",0))
            raw = max(0, self.damage(a["damage"], "damage", 2 if critical else 1)) if hit else 0
            loss = {"正常": raw, "免疫": 0, "抗性": raw // 2, "易伤": raw * 2}[a["mitigation"]]
        else:
            reaction = a["response"]
            pc = rank(check["total"], check["target"]) if check and check["passed"] else 0
            other = 0 if player and reaction == "直击" else rank(self.die("npc", 100), a["npcSkill"])
            attack, defense = (pc, other) if player else (other, pc)
            if attack < {1: 1, 2: 2, 5: 3}[a["difficulty"]]:
                attack = 0
            hit = attack > 0 and (attack > defense if reaction == "闪避" else attack >= defense)
            counter = reaction == "反击" and defense > attack
            critical = hit and attack >= 3
            winner = "pc" if player != counter else "npc"
            armor = a["npcArmor" if winner == "pc" else "pcArmor"]
            raw = 0
            if hit or counter:
                raw = self.damage(a[winner + "Damage"], "weapon", maximum=critical)
                raw += self.damage(a[winner + "Db"], "db", maximum=critical)
                if critical and a[winner + "Pierce"]:
                    raw += self.damage(a[winner + "Damage"], "impale")
            loss = max(0, raw - armor)
        victim = enemy if player != counter else self.hero
        result = dict(outcome="反击命中" if counter else "重击" if critical else "命中" if hit else "未命中")
        if hit or counter:
            result.update(target=victim, damage=loss, raw=raw, armor=armor, dice=self.trace)
            if loss:
                self.apply(victim, npc, loss, a, result)
        self.results.append(result)
        self.fight.effects.append(dict(action="exchange", **result))
        line = "交锋 · " + result["outcome"]
        if order.get("cover"):
            line += " · 半掩体 AC +2"
        if hit or counter:
            if self.trace:
                line += " · 伤害骰 " + " + ".join(map(str, self.trace))
            line += f" · 原伤害 {raw}" + (f" · 护甲 {armor}" if armor else "") + f" · 净伤害 {loss}"
            if victim == self.hero and result.get("injury"):
                line += " · " + result["injury"]
        self.reply.setdefault("log", []).append(line)
        return result

    def apply(self, victim, npc, loss, args, result):
        pc = victim == self.hero
        hp = self.stats["HP"] if pc else npc["hp"]
        maximum = self.stats.get("HP上限") if pc else npc.get("maxHp", hp)
        if not integer(maximum, hp, 9999):
            maximum = max(hp, self.limits["HP"]) if pc else hp
        if self.dnd and pc and self.stats.get("临时HP", 0) > 0:
            temp = self.stats["临时HP"]
            change = self.reply.setdefault("resources", {}).setdefault("临时HP", dict(before=temp))
            change["after"] = self.stats["临时HP"] = max(0, temp - loss)
            loss = max(0, loss - temp)
        after = max(0, hp - loss)
        if pc:
            self.reply.setdefault("resources", {}).setdefault("HP", dict(before=hp))["after"] = after
            self.stats["HP"] = after
        else:
            npc.setdefault("maxHp", maximum)
            npc["hp"] = after
        injury = self.state.setdefault("injuries", {}).setdefault(victim, {})
        if not self.dnd and not pc:
            injury["con"] = args["npcCon"]
        if not self.dnd and loss * 2 >= maximum:
            injury["major"] = True
            result["injury"] = "重伤"
            con = self.stats.get("体质", self.stats.get("CON")) if pc else args["npcCon"]
            if after and integer(con, 1, 999):
                if rank(self.die("constitution", 100), con) == 0:
                    injury["down"] = "重伤昏迷"
            elif after:
                result["injury"] = "重伤，待核对体质"
        if not after:
            if loss >= maximum + (hp if self.dnd else 0):
                injury["down"] = "死亡"
            else:
                injury["down"] = "濒死" if self.dnd or injury.get("major") else "昏迷"
        if injury.get("down"):
            result["injury"] = injury["down"]
        if pc and result.get("injury"):
            self.reply["injury"] = result["injury"]
        result["hp"] = after
