import type { Schema } from '../../api'
import type { Entry, Module } from '../../views/table/store'
import type { Attachment } from '../../views/table/moduleResources'
import { buildSceneBundle, sortScenes } from '../../views/table/sceneTree'
import type { View } from './PreparationActions'

export type Host = Schema<'PlayView'>
export type Source = Pick<
  Module,
  'id' | 'title' | 'system' | 'entries' | 'assets' | 'templates' | 'resources' | 'scenePlans'
>
export type StageResponse = Pick<Host, 'campaign_id' | 'actor' | 'generation' | 'revision'> & {
  modules: Source[]
  unavailable: string[]
}
export type Scene = {
  key: string
  module?: Source
  entry: Entry
  local?: string
  index: number
}
export function scope(view: Pick<Host, 'actor' | 'campaign_id' | 'generation'>) {
  return JSON.stringify([view.generation, view.actor, view.campaign_id])
}
export const stamp = (view: Host, sid: string) =>
  'arkham:scene-desk:' + JSON.stringify([scope(view), sid])
export function stageScenes(modules: Source[], prep?: View) {
  const list: Scene[] = []
  const local = new Map<string, string>()
  for (const row of prep?.objects ?? []) {
    if (row.status === 'linked' && row.source && row.kind === 'scene')
      local.set(JSON.stringify([row.source.module_id, row.source.entry_id]), row.id)
  }
  for (const module of modules) {
    const entries = sortScenes(module.entries.filter((e) => e.kind === '场景'))
    for (const entry of entries) {
      const key = JSON.stringify([module.id, entry.id])
      list.push({ key, module, entry, local: local.get(key), index: list.length + 1 })
    }
  }
  for (const row of prep?.objects ?? []) {
    if (row.kind !== 'scene' || row.status === 'unavailable' || row.source) continue
    list.push({
      key: JSON.stringify([null, row.id]),
      local: row.id,
      entry: { id: row.id, kind: '场景', name: row.label, text: '' },
      index: list.length + 1,
    })
  }
  return list
}
export function sceneDetail(scene: Scene, prep?: View) {
  const entries = scene.module?.entries ?? []
  const bundle = buildSceneBundle(entries, scene.entry)
  const localScene = scene.local && prep?.objects.find((o) => o.id === scene.local)
  const parent = localScene ? localScene.parent : null
  const place = prep?.objects.find((o) => o.id === parent)
  const notes =
    prep?.notes.filter((n) => !!n.target && (n.target === scene.local || n.target === parent)) ?? []
  const cast =
    prep?.appearances
      .filter((a) => a.scene === scene.local)
      .map((a) => {
        const person = prep?.objects.find((p) => p.id === a.person)
        return { person, purpose: a.purpose }
      }) ?? []
  const ids = new Set([
    scene.entry.id,
    ...bundle.locations.map((e) => e.id),
    ...bundle.eventLanes.flatMap((l) => l.events.map((e) => e.entry.id)),
    ...bundle.entityGroups.flatMap((g) => g.items.map((r) => r.entry.id)),
  ])
  const seen = new Set<string>()
  const photos = (scene.module?.assets ?? [])
    .filter((a: Attachment) => {
      if (
        !a.entryId ||
        !ids.has(a.entryId) ||
        !['gallery', 'map'].includes(a.kind) ||
        !a.id ||
        seen.has(a.id)
      )
        return false
      seen.add(a.id)
      return true
    })
    .sort((a, b) => photoRank(a, scene.entry) - photoRank(b, scene.entry))
  return { bundle, notes, cast, photos, place: place?.label || bundle.locations[0]?.name }
}
function photoRank(a: Attachment, entry: Entry) {
  return (
    (a.entryId === entry.id ? 0 : 4) +
    (a.page && a.page === entry.page ? 0 : 1) +
    (a.kind === 'map' ? 2 : 0)
  )
}
export type SceneDetail = ReturnType<typeof sceneDetail>
export function restoreScene(
  rows: Scene[],
  saved: string | null,
  focus: string | null,
  active: boolean
) {
  const marker = rows.find((r) => r.key === saved)
  const plan = rows.find((r) => r.local === focus)
  const pick = (active ? marker : plan) ?? marker ?? plan ?? rows[0]
  return { pick, marker, plan }
}
