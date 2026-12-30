import { combine, keyOf } from './moduleResources'
import type { Module, Entry } from './store'
import type { PropPanel } from './tableProps'
import { buildSceneBundle } from './sceneTree'

export const types = {
  panel: '互动道具',
  battle: '战斗遭遇',
  explore: '探索地图',
  cue: '影音与资料',
}
export function planShelf(kind: ScenePlan['kind']) {
  return kind === 'explore' || kind === 'battle' ? '地图' : '素材'
}
export const panels = {
  item: '物品',
  document: '信件与文档',
  lock: '密码锁',
  dialogue: '对话',
  shop: '商店',
  watch: '怀表',
  watch_open: '打开的怀表',
  board: '调查板',
  terminal: '终端',
  radio: '收音机',
  html: '自定义界面',
} satisfies Record<PropPanel['kind'], string>
export const modes = {
  dialog: '弹窗',
  message: '消息',
  panel: '侧栏',
  full: '全屏',
  pinned: '常驻',
}
export const sides = ['玩家', '队友', '敌方', '中立'] as const
export type Deployment = {
  speed?: number
  range?: number
  reach?: number
  spell?: number
  side: (typeof sides)[number]
  entry?: string
  token?: string
  x: number
  y: number
  hidden?: boolean
}
// Authoring data only. Positions are percentages of the map image, never live grid coordinates.
export type ScenePlan = {
  id: string
  name: string
  kind: keyof typeof types
  entries: string[]
  media: string[]
  related: string[]
  publicMap?: string
  ready?: boolean
  trigger: string
  stop?: string
  notes?: string
  panel?: PropPanel
  grid?: import('./battleGrid').Grid
  units?: Deployment[]
  mapVersion?: string
}

export function sceneIds(m: Module, scene: Entry) {
  const b = buildSceneBundle(m.entries, scene)
  return new Set([
    scene.id,
    ...b.locations.map((l) => l.id),
    ...b.eventLanes.flatMap((l) => l.events.map((e) => e.entry.id)),
    ...b.entityGroups.flatMap((g) => g.items.map((i) => i.entry.id)),
  ])
}

export function planIndex(m: Module) {
  const entries = new Map(m.entries.map((e) => [e.id, e]))
  const media = new Map(
    combine([...(m.resources ?? []), ...(m.assets ?? [])]).map((a) => [keyOf(a), a])
  )
  const plans = m.scenePlans ?? []
  const byId = new Map(plans.map((p) => [p.id, p]))
  function links(p: ScenePlan) {
    return plans.filter(
      (q) => q.id !== p.id && (q.related.includes(p.id) || p.related.includes(q.id))
    )
  }
  function issues(p: ScenePlan) {
    const result: string[] = []
    if (!p.entries.length) result.push('未关联条目')
    if (
      p.entries.some((id) => !entries.has(id)) ||
      p.units?.some((u) => u.entry && !entries.has(u.entry))
    )
      result.push('条目缺失')
    if (p.media.some((k) => !media.has(k)) || p.units?.some((u) => u.token && !media.has(u.token)))
      result.push('素材缺失')
    if (p.mapVersion && p.mapVersion !== m.mapVersion && !m.mapVersions?.includes(p.mapVersion))
      result.push('地图版本待核对')
    if (p.related.some((id) => !byId.has(id))) result.push('关联方案缺失')
    if (p.kind === 'explore' && !p.mapVersion && !p.media.some((k) => media.get(k)?.kind === 'map'))
      result.push('未选地图')
    if (p.kind === 'cue' && !p.media.length) result.push('未选素材')
    if (p.kind === 'battle' && !p.units?.length) result.push('未部署棋子')
    if (!p.trigger.trim()) result.push('未设触发条件')
    return result
  }
  return { entries, media, plans, byId, links, issues }
}

export function savePlan(m: Module, plan: ScenePlan, remove = false) {
  const plans = m.scenePlans ?? []
  const next = plans
    .filter((p) => !remove || p.id !== plan.id)
    .map((p) => {
      if (p.id === plan.id) return plan
      const connected = !remove && plan.related.includes(p.id)
      if (connected === p.related.includes(plan.id)) return p
      return {
        ...p,
        related: connected ? [...p.related, plan.id] : p.related.filter((id) => id !== plan.id),
      }
    })
  if (!remove && !plans.some((p) => p.id === plan.id)) next.push(plan)
  return { scenePlans: next }
}
