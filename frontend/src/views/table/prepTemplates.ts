import cocTools from './prepTools.json'
import dndTools from './prepToolsDnd.json'
import type { PrepFocus, System } from './store'

export type PrepToolDef = {
  focus: string
  purpose: string
  fields: string[]
  sections?: EntrySectionDef[]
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
  随机表:
    '| d6 | 结果 | 说明 |\n| 1 | | |\n| 2 | | |\n| 3 | | |\n| 4 | | |\n| 5 | | |\n| 6 | | |\n',
}

const COC_ENTRY_TEMPLATES: Record<string, string> = {
  随机表: DND_ENTRY_TEMPLATES.随机表,
  概览: '【选团信息】时代 / 人数 / 预计时长 / 要求\n【模组简介】\n',
  真相: '【幕后事实】\n【因果关系】\n',
  导入: '【公开背景】\n【建卡说明】\n',
  人物: '【背景与性格】\n【扮演参考】\n【所知与看法】\n【行为反应】\n',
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

export function getEntrySections(system: System = 'coc', kind: string): EntrySectionDef[] {
  return getPrepTools(system)[kind]?.sections ?? []
}
