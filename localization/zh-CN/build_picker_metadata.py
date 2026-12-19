"""Build picker filters from the same local 5etools-cn snapshot as import_5etools."""
import json
import sys
from pathlib import Path
from import_5etools import entry_id, read

GROUPS = {
    "财宝": {"$A":"艺术品","$G":"宝石","$C":"钱币","TB":"贵金属条","TG":"贸易品"},
    "护甲与盾牌": {"LA":"轻甲","MA":"中甲","HA":"重甲","S":"盾牌"},
    "工具与乐器": {"AT":"工匠工具","T":"其他工具","INS":"乐器","GS":"游戏套组"},
    "坐骑与载具": {"MNT":"坐骑","TAH":"鞍具","VEH":"陆地载具","SHP":"船舶","SPC":"星舰","AIR":"飞行载具"},
    "武器与弹药": {"M":"近战","R":"远程","A":"弹药","AF":"弹药","EXP":"爆炸物"},
    "法器与卷轴": {"SCF":"施法法器","SC":"卷轴","WD":"魔杖","RD":"权杖"},
    "冒险用品": {"P":"药水","FD":"食物与饮品","RG":"戒指","G":"冒险装备","OTH":"其他用品"},
}
TYPES = {key:(group,sub) for group,items in GROUPS.items() for key,sub in items.items()}
ABILITIES = dict(zip("str dex con int wis cha".split(), "力量 敏捷 体质 智力 感知 魅力".split()))
CATEGORIES = {"D":"龙纹","DG":"黑暗赠礼","O":"起源","G":"通用","FS":"战斗风格","EB":"史诗恩赐",
              "FS:P":"战斗风格（圣武士）","FS:R":"战斗风格（游侠）"}


def feat(row):
    picks = set()
    for option in row.get("ability", []):
        picks.update(option)
        picks.update(option.get("choose", {}).get("from", []))
    required = {key for rule in row.get("prerequisite", []) for key in rule}
    needs = {"level":"等级","feat":"其他专长","ability":"属性值","race":"种族","background":"背景",
             "proficiency":"熟练项","campaign":"战役","feature":"特性","spellcasting":"施法",
             "spellcasting2020":"施法","spellcastingFeature":"施法"}
    result = {
        "category": CATEGORIES.get(row.get("category"), "种族专长" if "race" in required else "其他专长"),
        "pick_ability": [label for key,label in ABILITIES.items() if key in picks] or ["无属性提升"],
        "pick_requirement": sorted({needs.get(k,"其他条件") for k in required}) or ["无先决条件"],
    }
    text = json.dumps(row.get("entries", []), ensure_ascii=False)
    themes = {
        "施法": ("法术","戏法","施法"),
        "战斗": ("攻击","命中","武器"),
        "防护": ("护甲","抗性","豁免","防御"),
        "治疗与恢复": ("治疗","恢复生命","临时生命"),
        "技能与探索": ("技能","检定","工具","察觉"),
        "移动": ("速度","移动","传送"),
    }
    result["pick_theme"] = [label for label,words in themes.items() if any(w in text for w in words)] or ["其他"]
    if "additionalSpells" in row:
        result["pick_spell"] = "授予法术"
    else:
        result["pick_spell"] = "不授予法术"
    return result


def item(row):
    code = row.get("type","").split("|")[0]
    group, sub = TYPES.get(code, ("奇物","其他奇物") if row.get("wondrous") else ("其他","其他物品"))
    if sub == "其他奇物":
        for words, label in [("靴 鞋","靴鞋"),("披风 斗篷 长袍 衣 服","衣物与披风"),("手套 护腕","手套与护腕"),
                             ("头盔 头带 冠 帽","头饰"),("护符 项链 坠","项链与护符"),("袋 包 箱 瓶","容器")]:
            if any(word in row.get("name","") for word in words.split()):
                sub = label
                break
    if sub == "冒险装备":
        for words, label in [
            ("背包 箱 袋 囊 瓶 桶 盒 壶 罐 篮","容器"),
            ("套组 套装 补给包 装备包 工具包","套组与补给"),
            ("火把 灯 蜡烛 火绒 油瓶","照明与生火"),
            ("绳 索 钩 梯 帐篷 睡袋 毛毯 攀爬","旅行与露营"),
            ("衣 服 装束 长袍 鞋 靴 披风","衣物"),
            ("书 纸 笔 墨 地图 卷轴","书写与文献"),
        ]:
            if any(word in row.get("name","") for word in words.split()):
                sub = label
                break
    if row.get("potion") or row.get("poison"):
        sub = "毒药" if row.get("poison") else "药水"
    result = {"category":group,"item_type":sub,"pick_kind":sub}
    if group == "财宝" and isinstance(row.get("value"),(int,float)):
        value = row["value"]/100
        result["pick_price"] = "不足 10 金币" if value < 10 else "10–99 金币" if value < 100 else "100–999 金币" if value < 1000 else "1000 金币以上"
    if row.get("weaponCategory") in ("simple","martial"):
        result["weapon_type"] = {"simple":"简易","martial":"军用"}[row["weaponCategory"]]
    return result


def build(data):
    result = {}
    for file,keys in [("items-base",["baseitem"]),("items",["item","itemGroup"]),("feats",["feat"])]:
        doc = read(data / (file+".json"))
        for key in keys:
            for row in doc[key]:
                if row.get("name") and not row.get("_copy"):
                    result[entry_id(key,row)] = feat(row) if key=="feat" else item(row)
    return result


if __name__ == "__main__":
    Path(sys.argv[2]).write_text(json.dumps(build(Path(sys.argv[1])),ensure_ascii=False,sort_keys=True),encoding="utf8")
