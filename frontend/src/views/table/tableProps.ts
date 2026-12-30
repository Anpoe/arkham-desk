import type { Actor, State } from './store'

export type PropPanel = {
  schema: 1
  kind:
    | 'item'
    | 'watch'
    | 'watch_open'
    | 'document'
    | 'terminal'
    | 'lock'
    | 'radio'
    | 'shop'
    | 'board'
    | 'dialogue'
    | 'html'
  mode: 'dialog' | 'message' | 'panel' | 'full' | 'pinned'
  text: string
  scene?: string
  channels?: Record<string, string>
  html?: string
  script?: string
}

export type PropAction = {
  id: string
  branch: string
  owner: string
  version: string
  kind: 'inspect' | 'open' | 'wind' | 'turn' | 'describe' | 'listen' | 'unlock' | 'extract' | 'buy'
  value: string
}
export type PropView = {
  back?: boolean
  page?: number
  zoom?: boolean
  frequency?: number
  value?: number
  read?: number[]
}

export type TableProp = {
  version?: string
  panel?: PropPanel
  id: string
  origin: string
  owner: string
  name: string
  description: string
  template: 'item-v1'
  art?: { id: string; kind: 'map' | 'gallery'; digest: string }
}

export type PropChange =
  | { id: string; previous: string; panel: PropPanel; art?: TableProp['art'] }
  | { grant: TableProp }
  | { id: string; before: string; owner: string }

// The host never receives a merged inventory. This projection is for read-only lists only.
export function backpack(actor: Actor, props?: TableProp[]): Actor {
  if (!Array.isArray(props)) return actor
  const held = props.filter(
    (p) =>
      p?.template === 'item-v1' &&
      p.owner === actor.id &&
      typeof p.name === 'string' &&
      typeof p.description === 'string'
  )
  if (!held.length) return actor
  return { ...actor, items: [...actor.items, ...held.map((p) => p.name + ' · ' + p.description)] }
}

export function applyPropChanges(state: State, event: string, changes: PropChange[]) {
  const rows = [...(state.props ?? [])]
  const touched = new Set<string>()
  const views = { ...state.propViews }
  for (const change of changes) {
    const id = 'grant' in change ? change.grant.id : change.id
    if ('previous' in change) {
      const index = rows.findIndex((p) => p.id === id)
      const row = rows[index]
      if (
        !row ||
        touched.has(id) ||
        (row.version ?? row.origin) !== change.previous ||
        change.panel.schema !== 1
      )
        throw Error('道具版本已变化，请重新打开。')
      rows[index] = { ...row, version: event, panel: change.panel, art: change.art ?? row.art }
      // Only carry controls with compatible meanings. Keep the old snapshot intact for forks.
      const viewer = state.actors[0]?.id
      const previousKey = JSON.stringify([viewer, id, change.previous])
      const old = views[previousKey]
      const panel = change.panel
      const prior = row.panel
      if (old && prior?.schema === 1 && prior.kind === panel.kind) {
        const next: PropView = { zoom: old.zoom }
        if (panel.kind === 'radio') next.frequency = old.frequency
        if (panel.kind === 'terminal' || panel.kind === 'document' || panel.kind === 'board') {
          const sources = prior.text.split(/\n\s*\n/).filter(Boolean)
          const pages = panel.text.split(/\n\s*\n/).filter(Boolean)
          const relocate = (i: number) => pages.indexOf(sources[i])
          next.page = Math.max(0, relocate(old.page ?? 0))
          next.read = (old.read ?? []).map(relocate).filter((i) => i >= 0)
        }
        if (panel.kind === 'html' && prior.script === panel.script && prior.html === panel.html)
          next.value = old.value
        views[JSON.stringify([viewer, id, event])] = next
      }
      touched.add(id)
      continue
    }
    const owner = 'grant' in change ? change.grant.owner : change.owner
    const index = rows.findIndex((p) => p.id === id)
    if (!id || touched.has(id) || state.actors.filter((a) => a.id === owner).length !== 1)
      throw Error('道具编号或接收者已变化，请核对后重试。')
    if ('grant' in change) {
      const prop = change.grant
      if (index !== -1 || prop.origin !== event || prop.template !== 'item-v1')
        throw Error('道具已发放或来源不符，请核对后重试。')
      rows.push(prop)
    } else {
      if (
        index < 0 ||
        rows[index].owner !== change.before ||
        owner === change.before ||
        rows.filter((p) => p.id === id).length !== 1
      )
        throw Error('道具归属已变化，请核对后重试。')
      rows[index] = { ...rows[index], owner, version: event }
    }
    touched.add(id)
  }
  return { props: rows, propViews: views, propIds: [...touched] }
}
