import type { Term } from './DetailText'
import type { ExprContext } from './expressions'
import { entryRow } from './entryRows'

type Values = Record<string, unknown>
type Hint = [string, string, string]
const ordinary = new Set(
  '其他 目标 物品 时间 距离 范围 次数 等级 效果 选择 使用 自身 能力 生物 特性 原因 结果 部分 变化 需要 生命 物体 语言 速度 大小 位置 角色 名称 方向 数量 以及 方式'.split(
    ' '
  )
)

export function linkScope(source: Values, sheet: ExprContext | null) {
  const pick = (key: string) => entryRow(null, sheet?.[key], sheet)?.name
  return {
    klass: source.class || pick('klass'),
    subclass:
      source._subclass ||
      source.subclass ||
      (!source.class || source.class === pick('klass') ? pick('subclass') : undefined),
    race: source.race || source.species || pick('race') || pick('species'),
    level: source.class ? source.level : sheet?.level,
  }
}

export function referenceHints(source: Values) {
  const hints = new Map<string, Hint[]>()
  if (source._refs && typeof source._refs === 'object') {
    for (const [label, list] of Object.entries(source._refs)) {
      if (
        Array.isArray(list) &&
        list.length &&
        list.every(
          (h) => Array.isArray(h) && h.length === 3 && h.every((v) => typeof v === 'string')
        )
      )
        hints.set(label, list)
    }
  }
  return hints
}

export function relatedTerms(
  names: Map<string, Term[]>,
  name: string,
  scope: ReturnType<typeof linkScope>,
  before: string,
  after: string,
  hints?: Hint[]
) {
  const explicit =
    hints?.flatMap(([kind, target, book]) => {
      const found = (names.get(target) || []).filter(
        ([, type]) =>
          type === kind ||
          (kind === 'item' && type === 'magic_item') ||
          (kind === 'race' && type === 'species')
      )
      const exact = book && found.filter((t) => t[3]?.book?.toLowerCase() === book.toLowerCase())
      return exact && exact.length ? exact : found
    }) || []
  let choices = explicit.length ? explicit : names.get(name) || []
  if (!explicit.length || explicit.every((t) => t[1] === 'feature')) {
    if (
      (ordinary.has(name) &&
        !choices.some((t) => t[1] === 'feature' && scope.klass && t[3]?.klass === scope.klass)) ||
      (name === '法师' && /[施戏大]/.test(before.slice(-1)))
    )
      return []
    const context =
      /(?:施展|施放|法术|戏法)[「“《]?$/u.test(before) || /^[」”》]?(?:法术|戏法)/u.test(after)
        ? 'spell'
        : /^状态/.test(after)
          ? 'condition'
          : /^专长/.test(after)
            ? 'feat'
            : /^特性/.test(after)
              ? 'feature'
              : ''
    const specific = choices.filter((t) => t[1] === context)
    if (specific.length && !explicit.length) choices = specific
    choices = choices.filter(([, kind, , info]) => {
      if (kind === 'feature' && info?.klass && scope.klass && info.klass !== scope.klass)
        return false
      if (
        kind === 'feature' &&
        info?.subclass &&
        scope.subclass &&
        info.subclass !== scope.subclass
      )
        return false
      if (kind === 'trait' && scope.race && info?.race && info.race !== scope.race) return false
      if (
        kind === 'bestiary_reference' &&
        name.length === 2 &&
        !/(召唤|变成|一只|一头|一条)$/.test(before)
      )
        return false
      return true
    })
    const features = choices.filter(
      (t) => t[1] === 'feature' && scope.klass && t[3]?.klass === scope.klass
    )
    if (features.length) {
      const subclass = features.filter((t) => scope.subclass && t[3]?.subclass === scope.subclass)
      const core = features.filter((t) => !t[3]?.subclass)
      const group = subclass.length ? subclass : core.length ? core : features
      const level = Number(before.match(/(\d+)级(?:的)?$/)?.[1] || scope.level)
      const levels = group.map((t) => t[3]?.level || 0).filter((x) => x > 0 && x <= level)
      const chosen = levels.length ? Math.max(...levels) : 0
      const matching = chosen ? group.filter((t) => t[3]?.level === chosen) : group
      choices = matching.concat(
        choices.filter((t) => t[1] !== 'feature' && !(name === '属性值提升' && t[1] === 'feat'))
      )
    }
    if (choices.some((t) => t[1] === 'condition'))
      choices = choices.filter((t) => t[1] === 'condition')
  }
  const native = new Set(choices.filter((t) => !t[3]?.legacy).map((t) => t[1]))
  const seen = new Set<string>()
  return choices.filter(([, kind, id, info]) => {
    if (info?.legacy && native.has(kind)) return false
    const key = [kind, info?.subclass, info?.equivalent || id].join(':')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function termLabel([, kind, , info]: Term, label?: string) {
  const category: Record<string, string> = {
    optionalfeature: '可选特性',
    action: '动作',
    variantrule: '规则',
    language: '语言',
    status: '状态',
  }
  return [
    info?.klass || info?.race || category[info?.category || ''] || label || kind,
    info?.subclass,
    info?.level ? info.level + '级' : '',
    info?.source || info?.book,
  ]
    .filter(Boolean)
    .join(' · ')
}
