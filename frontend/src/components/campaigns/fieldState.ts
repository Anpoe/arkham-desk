import type { Schema } from '../../api'
import type { Entry } from '../../views/table/store'
import type { Host, Scene } from './stageModel'
export type Change = Schema<'FieldChange'>
export type Kind = Exclude<Change['category'], 'undo'>
export type Subject = Pick<Change, 'key' | 'name'> & { category: Kind; kind?: string }
export type Save = (change: Change) => Promise<boolean>
export const categories: Kind[] = [
  'person',
  'item',
  'clue',
  'quest',
  'scene',
  'event',
  'check',
  'combat',
  'other',
  'sale',
]
export function subject(scene: Scene, e: Entry): Subject {
  const category: Kind =
    (
      {
        人物: 'person',
        怪物: 'person',
        地点: 'scene',
        场景: 'scene',
        物品: 'item',
        宝藏与物品: 'item',
        传闻与线索: 'clue',
        道具: 'item',
        任务: 'quest',
        事件: 'event',
        线索: 'clue',
      } as Record<string, Kind>
    )[e.kind] ?? 'other'
  const source = scene.module?.entries.find((r) => r.id === e.id)
  return {
    key: JSON.stringify([source ? scene.module?.id : null, e.id]),
    name: e.name.slice(0, 400),
    category,
    kind: e.kind,
  }
}
export function readChanges(records: Host['records']) {
  const cancelled = new Set(records.flatMap((r) => (r.change?.undo ? [r.change.undo] : [])))
  const valid = records.flatMap((r) =>
    r.change && !cancelled.has(r.id) && !r.change.undo ? [{ id: r.id, change: r.change }] : []
  )
  const current = new Map<string, Change>()
  for (const { change } of valid) current.set(change.key, change)
  return { current, valid, latest: valid.at(-1), cancelled }
}
export function remaining(s: Schema<'Sale'>) {
  return s.stock - s.sold
}
