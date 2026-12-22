import { related } from './notes'
import type { Entry } from './store'

export type SceneLinkLayer = 'scene' | 'event' | 'location'

export type SceneEntityRef = {
  entry: Entry
  layer: SceneLinkLayer
  label: string
  via?: string
}

export type SceneEntityGroup = {
  key: string
  title: string
  items: SceneEntityRef[]
}

export type SceneEventLane = {
  order: number | null
  events: {
    entry: Entry
    label: string
    refs: SceneEntityRef[]
  }[]
}

export type SceneBundle = {
  scene: Entry
  locations: Entry[]
  eventLanes: SceneEventLane[]
  branches: { to: Entry; label: string }[]
  entityGroups: SceneEntityGroup[]
  unlinkedMentions: Entry[]
  counts: {
    people: number
    threats: number
    objects: number
    clues: number
    events: number
  }
}

export type SceneLocationGroup = {
  location: Entry | null
  scenes: Entry[]
}

export type SceneLocationNode = {
  location: Entry | null
  scenes: Entry[]
  children: SceneLocationNode[]
}

export type SceneTree = {
  overview: Entry[]
  globalEvents: Entry[]
  scenes: Entry[]
  groups: SceneLocationGroup[]
  locationTree: SceneLocationNode[]
  unassigned: Entry[]
  sceneAppearances: Map<string, Entry[]>
}

const PARENT_LOC_LABEL = /^(子地点位于|位于|属于|所属地点|坐落于|地处|上级地点)$/
const CONTAIN_LOC_LABEL = /^(包含|容纳|下属地点|包含子地点)$/

export function getLocationParentMap(entries: Entry[]): Map<string, string> {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const parents = new Map<string, string>()
  for (const e of entries) {
    if (e.kind !== '地点') continue
    for (const l of e.links ?? []) {
      const target = byId.get(l.to)
      if (!target || target.kind !== '地点' || target.id === e.id) continue
      const label = (l.label ?? '').trim()
      if (PARENT_LOC_LABEL.test(label) && !parents.has(e.id)) {
        parents.set(e.id, target.id)
      } else if (CONTAIN_LOC_LABEL.test(label) && !parents.has(target.id)) {
        parents.set(target.id, e.id)
      }
    }
  }
  return parents
}

export function getLocationPath(entries: Entry[], locationId: string): Entry[] {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const parents = getLocationParentMap(entries)
  const path: Entry[] = []
  const visited = new Set<string>()
  let cur: string | undefined = locationId
  while (cur && !visited.has(cur)) {
    visited.add(cur)
    const entry = byId.get(cur)
    if (!entry || entry.kind !== '地点') break
    path.unshift(entry)
    cur = parents.get(cur)
  }
  return path
}

const OVERVIEW_KINDS = new Set(['概览', '导入', '真相', '结局', '时间线'])
const IGNORE_MENTION_KINDS = new Set(['概览', '导入', '真相', '结局', '时间线', '随机表', '场景'])

const LAYER_PRIORITY: Record<SceneLinkLayer, number> = {
  scene: 3,
  event: 2,
  location: 1,
}

export function defaultSceneLabel(kind: string): string {
  if (kind === '地点') return '发生于'
  if (kind === '事件') return '包含事件'
  if (kind === '人物') return '在场'
  if (kind === '怪物' || kind === '遭遇') return '驻守'
  if (kind === '物品' || kind === '宝藏与物品') return '可互动'
  if (kind === '线索' || kind === '传闻与线索') return '线索或秘密'
  return '关联'
}

export function sortScenes(scenes: Entry[]): Entry[] {
  return [...scenes].sort((a, b) => {
    const ao = a.order ?? Number.POSITIVE_INFINITY
    const bo = b.order ?? Number.POSITIVE_INFINITY
    if (ao !== bo) return ao - bo
    const ap = a.page ?? Number.POSITIVE_INFINITY
    const bp = b.page ?? Number.POSITIVE_INFINITY
    if (ap !== bp) return ap - bp
    return a.name.localeCompare(b.name, 'zh-Hans-CN')
  })
}

function entityBucket(kind: string): { key: string; title: string } | null {
  if (kind === '人物') return { key: 'people', title: '在场人物' }
  if (kind === '怪物' || kind === '遭遇') return { key: 'threats', title: '怪物与遭遇' }
  if (kind === '物品' || kind === '宝藏与物品') return { key: 'objects', title: '可互动物与宝藏' }
  if (kind === '线索' || kind === '传闻与线索') return { key: 'clues', title: '传闻与线索' }
  if (kind === '规则') return { key: 'rules', title: '规则与机制' }
  if (kind === '组织' || kind === '派系' || kind === '任务') {
    return { key: 'other', title: '相关任务与势力' }
  }
  if (kind === '随机表' || kind === '便签') return { key: 'other', title: '相关任务与势力' }
  return null
}

export function buildSceneBundle(entries: Entry[], scene: Entry): SceneBundle {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const direct = related(entries, scene)

  const locations: Entry[] = []
  const seenLoc = new Set<string>()
  const eventMap = new Map<string, { entry: Entry; label: string }>()

  const collected = new Map<string, SceneEntityRef>()
  const addRef = (entry: Entry, layer: SceneLinkLayer, label: string, via?: string) => {
    if (entry.id === scene.id || entry.kind === '场景' || entry.kind === '地点' || entry.kind === '事件') {
      return
    }
    if (!entityBucket(entry.kind)) return
    const prev = collected.get(entry.id)
    if (!prev || LAYER_PRIORITY[layer] > LAYER_PRIORITY[prev.layer]) {
      collected.set(entry.id, { entry, layer, label, via })
    }
  }

  for (const rel of direct) {
    const t = rel.target
    if (t.kind === '地点') {
      if (!seenLoc.has(t.id)) {
        seenLoc.add(t.id)
        locations.push(t)
      }
      continue
    }
    if (t.kind === '事件') {
      if (!eventMap.has(t.id)) eventMap.set(t.id, { entry: t, label: rel.label })
      continue
    }
    addRef(t, 'scene', rel.label)
  }

  // Build ordered/parallel event lanes (same `order` = simultaneous)
  const laneMap = new Map<string, SceneEventLane>()
  for (const { entry: ev, label } of eventMap.values()) {
    const evRefs: SceneEntityRef[] = []
    for (const rel of related(entries, ev)) {
      if (rel.target.id === scene.id || rel.target.kind === '场景' || rel.target.kind === '地点') {
        continue
      }
      if (!entityBucket(rel.target.kind)) continue
      evRefs.push({ entry: rel.target, layer: 'event', label: rel.label, via: ev.name })
      addRef(rel.target, 'event', rel.label, ev.name)
    }
    const order = typeof ev.order === 'number' ? ev.order : null
    const laneKey = order === null ? 'none' : String(order)
    if (!laneMap.has(laneKey)) laneMap.set(laneKey, { order, events: [] })
    laneMap.get(laneKey)!.events.push({ entry: ev, label, refs: evRefs })
  }

  const eventLanes = [...laneMap.values()].sort((a, b) => {
    const ao = a.order ?? Number.POSITIVE_INFINITY
    const bo = b.order ?? Number.POSITIVE_INFINITY
    return ao - bo
  })

  // 2-hop via directly linked locations (excluding other scenes / nested locations to reduce noise)
  for (const loc of locations) {
    for (const rel of related(entries, loc)) {
      const t = rel.target
      if (t.id === scene.id || t.kind === '场景' || t.kind === '地点' || t.kind === '事件') {
        continue
      }
      addRef(t, 'location', rel.label, loc.name)
    }
  }

  const groupOrder = ['people', 'threats', 'objects', 'clues', 'rules', 'other']
  const grouped = new Map<string, SceneEntityGroup>()
  for (const ref of collected.values()) {
    const bucket = entityBucket(ref.entry.kind)
    if (!bucket) continue
    if (!grouped.has(bucket.key)) {
      grouped.set(bucket.key, { key: bucket.key, title: bucket.title, items: [] })
    }
    grouped.get(bucket.key)!.items.push(ref)
  }

  const entityGroups = groupOrder
    .map((key) => grouped.get(key))
    .filter((g): g is SceneEntityGroup => !!g && g.items.length > 0)
    .map((g) => ({
      ...g,
      items: g.items.sort((a, b) => LAYER_PRIORITY[b.layer] - LAYER_PRIORITY[a.layer]),
    }))

  const connectedIds = new Set<string>([
    scene.id,
    ...locations.map((l) => l.id),
    ...eventMap.keys(),
    ...collected.keys(),
    ...(scene.branches ?? []).map((b) => b.to),
  ])

  const scanText = [scene.text ?? '', ...[...eventMap.values()].map((x) => x.entry.text ?? '')].join(
    '\n'
  )
  const unlinkedMentions = entries.filter((e) => {
    if (connectedIds.has(e.id)) return false
    if (IGNORE_MENTION_KINDS.has(e.kind)) return false
    const name = e.name.trim()
    return name.length >= 2 && scanText.includes(name)
  })

  const branches = (scene.branches ?? [])
    .map((b) => {
      const to = byId.get(b.to)
      return to ? { to, label: b.label || '下一幕' } : null
    })
    .filter((b): b is { to: Entry; label: string } => !!b)

  return {
    scene,
    locations,
    eventLanes,
    branches,
    entityGroups,
    unlinkedMentions,
    counts: {
      people: grouped.get('people')?.items.length ?? 0,
      threats: grouped.get('threats')?.items.length ?? 0,
      objects: grouped.get('objects')?.items.length ?? 0,
      clues: grouped.get('clues')?.items.length ?? 0,
      events: eventMap.size,
    },
  }
}

export function buildGlobalEventLanes(entries: Entry[], globalEvents: Entry[]): SceneEventLane[] {
  const laneMap = new Map<string, SceneEventLane>()
  for (const ev of globalEvents) {
    const refs: SceneEntityRef[] = []
    for (const rel of related(entries, ev)) {
      if (rel.target.id === ev.id) continue
      if (!entityBucket(rel.target.kind) && rel.target.kind !== '地点' && rel.target.kind !== '场景') {
        continue
      }
      refs.push({ entry: rel.target, layer: 'event', label: rel.label, via: ev.name })
    }
    const order = typeof ev.order === 'number' ? ev.order : null
    const laneKey = order === null ? 'none' : String(order)
    if (!laneMap.has(laneKey)) laneMap.set(laneKey, { order, events: [] })
    laneMap.get(laneKey)!.events.push({ entry: ev, label: '暗线', refs })
  }
  return [...laneMap.values()].sort((a, b) => {
    const ao = a.order ?? Number.POSITIVE_INFINITY
    const bo = b.order ?? Number.POSITIVE_INFINITY
    return ao - bo
  })
}

export function buildSceneTree(entries: Entry[]): SceneTree {
  const overview = entries.filter((e) => OVERVIEW_KINDS.has(e.kind))
  const globalEvents = sortScenes(entries.filter((e) => e.kind === '事件' && e.global))
  const globalEventIds = new Set(globalEvents.map((e) => e.id))
  const scenes = sortScenes(entries.filter((e) => e.kind === '场景'))

  const sceneAppearances = new Map<string, Entry[]>()
  const addAppearance = (entryId: string, scene: Entry) => {
    const list = sceneAppearances.get(entryId) ?? []
    if (!list.some((s) => s.id === scene.id)) {
      list.push(scene)
      sceneAppearances.set(entryId, list)
    }
  }

  const locGroupMap = new Map<string, SceneLocationGroup>()
  const covered = new Set<string>()

  for (const scene of scenes) {
    covered.add(scene.id)
    const bundle = buildSceneBundle(entries, scene)
    for (const loc of bundle.locations) {
      covered.add(loc.id)
      addAppearance(loc.id, scene)
    }
    for (const lane of bundle.eventLanes) {
      for (const ev of lane.events) {
        covered.add(ev.entry.id)
        addAppearance(ev.entry.id, scene)
      }
    }
    for (const group of bundle.entityGroups) {
      for (const item of group.items) {
        covered.add(item.entry.id)
        addAppearance(item.entry.id, scene)
      }
    }

    const primaryLoc = bundle.locations[0] ?? null
    const locKey = primaryLoc ? primaryLoc.id : '__none__'
    if (!locGroupMap.has(locKey)) {
      locGroupMap.set(locKey, { location: primaryLoc, scenes: [] })
    }
    locGroupMap.get(locKey)!.scenes.push(scene)
  }

  const groups = [...locGroupMap.values()].sort((a, b) => {
    if (!a.location && b.location) return 1
    if (a.location && !b.location) return -1
    const ao = a.scenes[0]?.order ?? a.scenes[0]?.page ?? Number.POSITIVE_INFINITY
    const bo = b.scenes[0]?.order ?? b.scenes[0]?.page ?? Number.POSITIVE_INFINITY
    return ao - bo
  })

  const unassigned = entries.filter(
    (e) =>
      !covered.has(e.id) &&
      !globalEventIds.has(e.id) &&
      !OVERVIEW_KINDS.has(e.kind) &&
      e.kind !== '场景' &&
      e.kind !== '地点'
  )

  // Build nested location tree using 子地点位于 / 位于 / 包含 edges (only keeping active branches)
  const byId = new Map(entries.map((e) => [e.id, e]))
  const parentMap = getLocationParentMap(entries)
  const childrenMap = new Map<string, string[]>()
  for (const [childId, parentId] of parentMap.entries()) {
    const list = childrenMap.get(parentId) ?? []
    list.push(childId)
    childrenMap.set(parentId, list)
  }

  const scenesByLoc = new Map<string, Entry[]>()
  for (const g of groups) {
    if (g.location) scenesByLoc.set(g.location.id, g.scenes)
  }

  const visitedBuild = new Set<string>()
  function buildNode(locId: string): SceneLocationNode | null {
    if (visitedBuild.has(locId)) return null
    const loc = byId.get(locId)
    if (!loc || loc.kind !== '地点') return null
    visitedBuild.add(locId)
    const directScenes = scenesByLoc.get(locId) ?? []
    const childNodes = (childrenMap.get(locId) ?? [])
      .map((cid) => buildNode(cid))
      .filter((n): n is SceneLocationNode => !!n)
    if (!directScenes.length && !childNodes.length) return null
    return { location: loc, scenes: directScenes, children: childNodes }
  }

  const activeLocIds = new Set(scenesByLoc.keys())
  const rootIds: string[] = []
  for (const id of activeLocIds) {
    const path = getLocationPath(entries, id)
    const rootId = path[0]?.id ?? id
    if (!rootIds.includes(rootId)) rootIds.push(rootId)
  }

  const locationTree: SceneLocationNode[] = rootIds
    .map((id) => buildNode(id))
    .filter((n): n is SceneLocationNode => !!n)

  const noneGroup = groups.find((g) => g.location === null)
  if (noneGroup?.scenes.length) {
    locationTree.push({ location: null, scenes: noneGroup.scenes, children: [] })
  }

  return { overview, globalEvents, scenes, groups, locationTree, unassigned, sceneAppearances }
}

export function reorderScenes(entries: Entry[], orderedSceneIds: string[]): Entry[] {
  const rank = new Map(orderedSceneIds.map((id, i) => [id, i + 1]))
  return entries.map((e) => (rank.has(e.id) ? { ...e, order: rank.get(e.id) } : e))
}

export function unlinkEntryFromScene(
  entries: Entry[],
  sceneId: string,
  targetId: string
): Entry[] {
  return entries.map((e) => {
    if (e.id === sceneId) {
      const next = (e.links ?? []).filter((l) => l.to !== targetId)
      return next.length === (e.links ?? []).length ? e : { ...e, links: next }
    }
    if (e.id === targetId) {
      const next = (e.links ?? []).filter((l) => l.to !== sceneId)
      return next.length === (e.links ?? []).length ? e : { ...e, links: next }
    }
    return e
  })
}

export function addSceneBranch(
  entries: Entry[],
  sceneId: string,
  targetId: string,
  label: string
): Entry[] {
  if (!sceneId || !targetId || sceneId === targetId) return entries
  const text = label.trim() || '下一幕'
  return entries.map((e) => {
    if (e.id !== sceneId) return e
    const existing = e.branches ?? []
    if (existing.some((b) => b.to === targetId && b.label === text)) return e
    return { ...e, branches: [...existing, { to: targetId, label: text }] }
  })
}

export function removeSceneBranch(entries: Entry[], sceneId: string, index: number): Entry[] {
  return entries.map((e) => {
    if (e.id !== sceneId) return e
    const existing = e.branches ?? []
    if (index < 0 || index >= existing.length) return e
    return { ...e, branches: existing.filter((_, i) => i !== index) }
  })
}

export function linkEntryToScene(
  entries: Entry[],
  sceneId: string,
  targetId: string,
  label?: string
): Entry[] {
  const target = entries.find((e) => e.id === targetId)
  if (!target || sceneId === targetId) return entries
  const edgeLabel = label?.trim() || defaultSceneLabel(target.kind)
  return entries.map((e) => {
    if (e.id !== sceneId) return e
    const existing = e.links ?? []
    if (existing.some((l) => l.to === targetId)) return e
    return { ...e, links: [...existing, { to: targetId, label: edgeLabel }] }
  })
}
