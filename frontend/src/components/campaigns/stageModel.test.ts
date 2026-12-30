import { describe, it, expect } from 'vitest'
import { parseDisclosureRows } from '../../views/table/sceneReading'
import { restoreScene, sceneDetail, stageScenes, stamp, type Host, type Source } from './stageModel'
import type { View } from './PreparationActions'
const source: Source = {
  id: 'origin',
  system: 'dnd',
  title: 'Bridge',
  entries: [
    { id: 'end', name: 'Watch', kind: '场景', order: 2, text: '' },
    {
      id: 'begin',
      name: 'Watch',
      kind: '场景',
      order: 1,
      text: '',
      links: [
        { to: 'person', label: '在场' },
        { to: 'place', label: '发生于' },
      ],
      page: 5,
      branches: [{ to: 'end', label: 'Cross' }],
    },
    { id: 'place', name: 'Dock', kind: '地点', text: '' },
    { id: 'person', name: 'Guard', kind: '人物', text: '' },
  ],
  assets: [
    { id: 'title', title: 'a', kind: 'gallery', page: 1, entryId: 'begin' },
    { id: 'view', title: 'b', kind: 'gallery', page: 5, entryId: 'begin' },
    { id: 'hidden', title: 'c', kind: 'map', entryId: 'end' },
  ],
}
const prep = {
  objects: [
    {
      kind: 'scene',
      id: 'local',
      source: { module_id: 'origin', entry_id: 'begin' },
      status: 'linked',
    },
    { kind: 'scene', id: 'manual', source: null, label: 'Fork', status: 'local' },
    {
      kind: 'scene',
      id: 'missing',
      source: { module_id: 'off', entry_id: 'begin' },
      label: 'Do not leak',
      status: 'unavailable',
    },
  ],
  notes: [
    { target: 'local', body: 'first' },
    { target: 'manual', body: 'second' },
  ],
  appearances: [],
} as unknown as View
describe('personal stage', () => {
  it('keeps source and local scenes separate, adopts once, and never infers identity by name', () => {
    const scenes = stageScenes([source, { ...source, id: 'other' }], prep)
    expect(scenes.map((s) => s.local)).toEqual(['local', undefined, undefined, undefined, 'manual'])
    expect(new Set(scenes.map((s) => s.key)).size).toBe(5)
    const info = sceneDetail(scenes[0], prep)
    expect(info.notes.map((n) => n.body)).toEqual(['first'])
    expect(info.place).toBe('Dock')
    expect(info.bundle.entityGroups[0].items[0].entry.name).toBe('Guard')
    expect(info.bundle.branches[0].to.id).toBe('end')
    expect(info.photos.map((p) => p.id)).toEqual(['view', 'title'])
    expect(sceneDetail(scenes[2], prep).notes).toEqual([])
  })
  it('restores the bookmark during play and gives preparation priority between sessions', () => {
    const scenes = stageScenes([source], prep)
    expect(restoreScene(scenes, scenes[1].key, 'local', true).pick).toBe(scenes[1])
    expect(restoreScene(scenes, scenes[1].key, 'local', false).pick).toBe(scenes[0])
    expect(restoreScene(scenes, 'lost', null, true).marker).toBeUndefined()
    expect(restoreScene([], null, null, true).pick).toBeUndefined()
  })
  it('scopes local markers by owner, campaign, restored database and session', () => {
    const a = { campaign_id: '1', generation: 'base', actor: 'u' } as Host
    expect(
      new Set([
        stamp(a, 's'),
        stamp(a, 's2'),
        stamp({ ...a, campaign_id: '2' }, 's'),
        stamp({ ...a, actor: 'v' }, 's'),
        stamp({ ...a, generation: 'new' }, 's'),
      ]).size
    ).toBe(5)
  })
  it('preserves an unmatched disclosure as private free text', () => {
    expect(parseDisclosureRows('[pass] DC 12 → clue\nhidden')).toEqual([
      { kind: 'rule', grade: 'pass', condition: 'DC 12', result: 'clue' },
      { kind: 'text', raw: 'hidden' },
    ])
  })
})
