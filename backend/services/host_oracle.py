"""Private yes/no rulings for unresolved facts in a single story branch."""
import secrets

from . import world_memory

from .host_world import valid_ref
from .keeper import error, label

ODDS = [10, 25, 50, 75, 90]
GUIDE = """
仅当未知事实实质影响行动且没有既定答案时，才用 oracle。先核对模组含秘密、存档变化与日程、
适用规则、指定随机表，材料不全先查原文。普通细节直接叙述，不裁定核心真相，不代替角色检定。
先按主体或地点用 recall_world 查当前事实和历史。沿用 record_world 的 kind、subject、slot 和原命题、ref。
返回 fact 时采用当前世界记录，不重投。裁定已自动保存为私密事实，无需重复登记。
按客观情境预定概率（极低10、偏低25、均等50、偏高75、极高90），不为迎合或制造冲突调整。
以返回的原问题和 answer 为准。固定事实长期沿用；临时状态只有实际经过足以改变情况的时间且仍未知时
才可用原 ref 填 change 再裁定。已发生的明确变化直接优先。只叙述角色可感知的部分，禁止透露工具、依据和骰点。
"""


def specs(tool):
    word = {"type": "string"}
    return (
        tool("oracle", "暗裁一个未知事实，subject 为对象名，slot 为稳定肯定式属性（如存在后门）。ref 为主体和属性组成的稳定英文编号，如 clinic_back_door。"
             "question 用含主体的肯定式是非问句，basis 仅写客观依据。temporary 仅用于随时间变化的状态。"
             "change 首次或复查填空串，重新裁定时填情境变化依据。返回原命题及是非答案。",
             kind=dict(word, enum=list(world_memory.KINDS)), subject=word, slot=word,
             ref=word, question=word, basis=word, probability={"type": "integer", "enum": ODDS},
             temporary={"type": "boolean"}, change=word),
    )


def resolve(world, journal, *, kind, subject, slot, ref, question, basis, probability, temporary, change):
    if (not valid_ref(ref) or not label(question, 120)
            or not label(basis, 160) or type(probability) is not int or probability not in ODDS
            or type(temporary) is not bool or (change != "" and not label(change, 120))):
        return error("请核对事实编号、问题、依据、概率和变化。")

    def draw(key, proposition):
        # The journal keeps unfinished rolls only. Committed truth lives in world memory.
        with journal.pending_rolls() as rolls:
            pending = rolls.setdefault("@oracle", [])
            for item in pending:
                saved = item.get("identity")
                if (saved == list(key) or item["ref"] == ref or
                        world_memory.question_key(item["question"]) == world_memory.question_key(proposition)):
                    if saved and saved != list(key):
                        return error("待结算的裁定与对象属性不符，请核对原请求。")
                    if item["minute"] != world.now or item["source"] != world.source:
                        return error("请先恢复原裁定时的剧情时间。")
                    return item
            value = secrets.randbelow(100) + 1
            result = dict(ref=ref, question=proposition, basis=basis, probability=probability,
                          temporary=temporary, change=change, roll=value, answer=value <= probability,
                          minute=world.now, source=world.source, scene=world.reply.get("scene", world.scene),
                          identity=list(key))
            pending.append(result)
            return result

    return world_memory.resolve_unknown(world, kind, subject, slot, ref, question, temporary, change, draw)
