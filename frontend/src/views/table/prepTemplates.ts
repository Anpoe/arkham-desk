import cocTools from './prepTools.json'
import dndTools from './prepToolsDnd.json'
import type { PrepFocus, System } from './store'

export type PrepToolDef = {
  focus: string
  purpose: string
  fields: string[]
  gated: boolean
}

export function getPrepTools(system: System = 'coc'): Record<string, PrepToolDef> {
  return system === 'dnd' ? dndTools : cocTools
}

export function getPrepKinds(system: System = 'coc'): string[] {
  return [...Object.keys(getPrepTools(system)), '便签']
}

export function hasPrepKind(kind: string): boolean {
  return Object.hasOwn(cocTools, kind) || Object.hasOwn(dndTools, kind)
}

export function getFocusLabels(system: System = 'coc'): Record<PrepFocus, string> {
  if (system === 'dnd') {
    return {
      all: '综合提取',
      world: '世界与剧情',
      mechanics: '战斗、资源与机制',
      play: '跑团速查与探索',
    }
  }
  return {
    all: '综合提取',
    world: '背景、人物与事件',
    mechanics: '物品、规则与结局',
    play: '场景与线索',
  }
}

const DND_ENTRY_TEMPLATES: Record<string, string> = {
  概览: '【基本信息】推荐等级 / 预计人数 / 风格基调 / 预计时长\n【主线梗概】\n',
  导入: '【玩家背景】\n【建卡说明】\n【冒险钩子】\n',
  真相: '【幕后真相】\n【关键因果】\n',
  任务: '【发布者】\n【目标】\n【阶段与分支】\n【奖励】\n【失败后果】\n',
  人物: '【态度与性格】初始态度（友善/中立/敌对），性格/理想/牵绊/缺陷\n【所知与服务】\n【扮演参考】\n',
  派系: '【立场与目标】\n【成员与资源】\n【敌友与声望】\n【当前计划】\n',
  地点: '【环境与布局】\n【出入口与地形】\n【陷阱与机关】\n【在场人物】\n【驻守怪物】\n【宝藏与物品】\n',
  事件: '【触发条件】\n【事件经过】\n【影响与后续】\n',
  怪物: '体型与类别，阵营。\n护甲等级：\n生命值：\n速度：\n力量10（+0） 敏捷10（+0） 体质10（+0） 智力10（+0） 感知10（+0） 魅力10（+0）\n感官：\n语言：\n挑战等级：\n【特性】\n【动作】\n【战术与士气】\n',
  宝藏与物品: '【外观与来历】\n【效果与条件】\n【位置与持有者】\n【魔法属性】\n',
  规则: '【规则】\n【对策与豁免】\n',
  遭遇: '【触发条件】\n【参与单位】\n【地形与环境】\n【波次与战术】\n【非战斗解法与结束条件】\n【奖励】\n',
  结局: '【达成条件】\n【结果与奖励】\n【后续钩子】\n',
  传闻与线索: '【真伪与内容】\n【获取途径与DC】\n【指向】\n',
  场景: '【朗读描述】\n【在场对象】\n【互动与检定】\n【变化与后续】\n',
  随机表: '| d6 | 结果 | 说明 |\n| 1 | | |\n| 2 | | |\n| 3 | | |\n| 4 | | |\n| 5 | | |\n| 6 | | |\n',
}

const COC_ENTRY_TEMPLATES: Record<string, string> = {
  概览: '【选团信息】时代 / 人数 / 预计时长 / 要求\n【模组简介】\n',
  真相: '【幕后事实】\n【因果关系】\n',
  导入: '【公开背景】\n【建卡说明】\n',
  人物: '【背景与性格】\n【扮演参考】\n【所知与看法】\n【行为反应】\n【属性与能力】\n',
  组织: '【背景与成员】\n【职责与立场】\n【资源与目标】\n【当前行动】\n',
  地点: '【环境布局】\n【出入口与区域】\n【物品与可发现信息】\n【特殊机制】\n',
  事件: '【触发条件】\n【事件经过】\n【参与者与影响】\n',
  物品: '【外观与来历】\n【位置与持有者】\n【用途、条件与效果】\n',
  规则: '【机制说明】\n【数值与表格】\n【例外情况】\n',
  遭遇: '【触发条件】\n【参与单位与数值】\n【环境与战术】\n【结束条件与奖励】\n',
  结局: '【达成条件】\n【结果与奖励】\n【后日谈】\n',
  线索: '【线索内容】\n【获取途径与检定】\n【指向】\n',
  场景: '【场景描述】\n【在场对象】\n【互动条件与变化】\n',
}

export function getEntryTemplate(system: System = 'coc', kind: string): string {
  const map = system === 'dnd' ? DND_ENTRY_TEMPLATES : COC_ENTRY_TEMPLATES
  return map[kind] ?? ''
}

export function isDefaultEntryTemplate(system: System = 'coc', text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  const map = system === 'dnd' ? DND_ENTRY_TEMPLATES : COC_ENTRY_TEMPLATES
  return Object.values(map).some((tpl) => tpl.trim() === trimmed)
}

export type EntrySectionDef = {
  label: string
  hint?: string
  rows?: number
}

const DND_SECTIONS: Record<string, EntrySectionDef[]> = {
  概览: [
    { label: '基本信息', hint: '推荐等级 / 预计人数 / 风格基调 / 预计时长', rows: 2 },
    { label: '主线梗概', hint: '用两三句话讲清本模组核心冲突与目标', rows: 3 },
  ],
  导入: [
    { label: '玩家背景', hint: '建卡与开团前可公开给玩家的设定', rows: 3 },
    { label: '建卡说明', hint: '允许的规则书、种族/职业限制、起始装备', rows: 2 },
    { label: '冒险钩子', hint: '为什么玩家愿意接下这场冒险', rows: 2 },
  ],
  真相: [
    { label: '幕后真相', hint: '只有主持人知道的反派计划或关键秘密', rows: 3 },
    { label: '关键因果', hint: '事件背后的因果链', rows: 2 },
  ],
  任务: [
    { label: '发布者', hint: '谁发布任务、地点在哪', rows: 1 },
    { label: '目标', hint: '玩家需要完成的具体事项', rows: 2 },
    { label: '阶段与分支', hint: '关键推进步骤或可选做法', rows: 3 },
    { label: '奖励', hint: '金币 / 经验 / 里程碑 / 声望 / 物品', rows: 2 },
    { label: '失败后果', hint: '超时或失败会发生什么', rows: 2 },
  ],
  人物: [
    { label: '态度与性格', hint: '初始态度（友善/中立/敌对），性格、理想、牵绊、缺陷', rows: 3 },
    { label: '所知与服务', hint: '知道什么情报、能提供哪些交易/协助、检定 DC', rows: 3 },
    { label: '扮演参考', hint: '说话语气、口头禅、习惯动作与遇敌反应', rows: 2 },
  ],
  派系: [
    { label: '立场与目标', hint: '信奉理念与核心诉求', rows: 2 },
    { label: '成员与资源', hint: '代表人物、部队、据点或特殊资源', rows: 2 },
    { label: '敌友与声望', hint: '盟友/敌对势力，以及与玩家的关系变化', rows: 2 },
    { label: '当前计划', hint: '正在推进的行动或阴谋', rows: 2 },
  ],
  地点: [
    { label: '环境与布局', hint: '整体氛围、尺寸、可见特征', rows: 3 },
    { label: '出入口与地形', hint: '门锁 DC、光照、掩体、困难地形', rows: 2 },
    { label: '陷阱与机关', hint: '触发条件、察觉/解除 DC、豁免与伤害、是否重置', rows: 2 },
    { label: '在场人物', hint: '常驻或当前在此的 NPC', rows: 2 },
    { label: '驻守怪物', hint: '怪物及参战野兽（如野猪、狼）的数量与位置', rows: 2 },
    { label: '宝藏与物品', hint: '可搜刮的金币、道具、魔法物品与藏匿位置', rows: 2 },
  ],
  事件: [
    { label: '触发条件', hint: '何时或满足什么条件时发生', rows: 2 },
    { label: '事件经过', hint: '按顺序发生了什么', rows: 3 },
    { label: '影响与后续', hint: '对人物、地点或任务的影响', rows: 2 },
  ],
  宝藏与物品: [
    { label: '外观与来历', hint: '材质、外形与背景故事', rows: 2 },
    { label: '效果与条件', hint: '实际用途、使用条件、检定或副作用', rows: 3 },
    { label: '位置与持有者', hint: '在哪里找到、目前谁持有', rows: 1 },
    { label: '魔法属性', hint: '稀有度、是否需同调、充能、诅咒、鉴定方式', rows: 2 },
  ],
  规则: [
    { label: '规则', hint: '完整机制、数值、触发条件或表格', rows: 3 },
    { label: '对策与豁免', hint: '检定/豁免 DC、破解或回避方式', rows: 3 },
  ],
  遭遇: [
    { label: '触发条件', hint: '怎么开打或触发危机', rows: 2 },
    { label: '参与单位', hint: '参战怪物与在场人物及数量', rows: 2 },
    { label: '地形与环境', hint: '可利用的掩体、高台、机关、光照', rows: 2 },
    { label: '波次与战术', hint: '敌人怎么打、增援时机、何时逃跑或投降', rows: 3 },
    { label: '非战斗解法与结束条件', hint: '谈判/潜行/绕行条件与结束标准', rows: 2 },
    { label: '奖励', hint: '经验、战利品或剧情推进', rows: 2 },
  ],
  结局: [
    { label: '达成条件', hint: '满足什么条件进入该结局', rows: 2 },
    { label: '结果与奖励', hint: '最终结果、报酬与结算', rows: 2 },
    { label: '后续钩子', hint: '可供后续战役延伸的线索', rows: 2 },
  ],
  传闻与线索: [
    { label: '真伪与内容', hint: '真 / 假 / 半真半假，以及具体内容', rows: 2 },
    { label: '获取途径与DC', hint: '从哪获取、需要什么检定和 DC', rows: 2 },
    { label: '指向', hint: '引向哪个地点、人物、任务或真相', rows: 2 },
  ],
  场景: [
    { label: '朗读描述', hint: '可直接念给玩家听的开场画面', rows: 3 },
    { label: '在场对象', hint: '本场景出现的人物、怪物与物品', rows: 2 },
    { label: '互动与检定', hint: '玩家能做什么、对应检定与 DC', rows: 3 },
    { label: '变化与后续', hint: '互动后发生什么变化或跳转', rows: 2 },
  ],
}

const COC_SECTIONS: Record<string, EntrySectionDef[]> = {
  概览: [
    { label: '选团信息', hint: '时代 / 人数 / 预计时长 / 建卡要求', rows: 2 },
    { label: '模组简介', hint: '核心悬念与故事梗概', rows: 3 },
  ],
  真相: [
    { label: '幕后事实', hint: '案件与事件的真实经过', rows: 3 },
    { label: '因果关系', hint: '关键人物动机与神话联系', rows: 2 },
  ],
  导入: [
    { label: '公开背景', hint: '允许调查员开团前得知的信息', rows: 3 },
    { label: '建卡说明', hint: '推荐职业、技能与背景要求', rows: 2 },
  ],
  人物: [
    { label: '背景与性格', hint: '过往经历、性格与当前处境', rows: 3 },
    { label: '扮演参考', hint: '语气、动作习惯、出场状态', rows: 2 },
    { label: '所知与看法', hint: '亲历、转述、误解与隐瞒内容', rows: 3 },
    { label: '行为反应', hint: '面对质问、威逼、帮助时的反应', rows: 2 },
    { label: '属性与能力', hint: '关键技能、属性数值或法术', rows: 2 },
  ],
  组织: [
    { label: '背景与成员', hint: '机构来历、架构与已知成员', rows: 2 },
    { label: '职责与立场', hint: '公开职责与隐藏态度', rows: 2 },
    { label: '资源与目标', hint: '掌握的人手、档案、资源与诉求', rows: 2 },
    { label: '当前行动', hint: '正在进行的调查或计划', rows: 2 },
  ],
  地点: [
    { label: '环境布局', hint: '空间结构、氛围与感官细节', rows: 3 },
    { label: '出入口与区域', hint: '门窗、上锁状态、相邻房间', rows: 2 },
    { label: '物品与可发现信息', hint: '可见物件与调查检定后发现的内容', rows: 3 },
    { label: '特殊机制', hint: '理智损失、环境危险或特殊规则', rows: 2 },
  ],
  事件: [
    { label: '触发条件', hint: '时间点或触发条件', rows: 2 },
    { label: '事件经过', hint: '发生了什么', rows: 3 },
    { label: '参与者与影响', hint: '涉及谁、带来什么变化', rows: 2 },
  ],
  物品: [
    { label: '外观与来历', hint: '外形特征、状态与背景', rows: 2 },
    { label: '位置与持有者', hint: '存放位置或当前保管人', rows: 1 },
    { label: '用途、条件与效果', hint: '使用条件、效果、代价或检定', rows: 3 },
  ],
  规则: [
    { label: '机制说明', hint: '触发条件、流程与限制', rows: 3 },
    { label: '数值与表格', hint: '检定难度、奖励/惩罚骰、理智损失', rows: 3 },
    { label: '例外情况', hint: '特殊处理或作者提示', rows: 2 },
  ],
  遭遇: [
    { label: '触发条件', hint: '何时遭遇、先攻/突袭情况', rows: 2 },
    { label: '参与单位与数值', hint: '敌方属性、攻击、护甲与理智损失', rows: 3 },
    { label: '环境与战术', hint: '地形特征与作者给出的行为模式', rows: 2 },
    { label: '结束条件与奖励', hint: '脱战/击退/失败后果与奖励', rows: 2 },
  ],
  结局: [
    { label: '达成条件', hint: '达成此结局所需的条件', rows: 2 },
    { label: '结果与奖励', hint: '最终结果、理智奖励与技能成长', rows: 2 },
    { label: '后日谈', hint: '后续影响与调查员去向', rows: 2 },
  ],
  线索: [
    { label: '线索内容', hint: '证据具体说明了什么', rows: 2 },
    { label: '获取途径与检定', hint: '技能检定、难度与失败后果', rows: 2 },
    { label: '指向', hint: '关联到哪位人物、地点或真相', rows: 2 },
  ],
  场景: [
    { label: '场景描述', hint: '开场氛围与调查员可见内容', rows: 3 },
    { label: '在场对象', hint: '在场人物、物品与线索', rows: 2 },
    { label: '互动条件与变化', hint: '检定、触发事件与后续跳转', rows: 3 },
  ],
}

export function getEntrySections(system: System = 'coc', kind: string): EntrySectionDef[] {
  const map = system === 'dnd' ? DND_SECTIONS : COC_SECTIONS
  return map[kind] ?? []
}
