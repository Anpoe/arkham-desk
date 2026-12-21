import { describe, expect, it } from 'vitest'
import {
  addSceneBranch,
  buildSceneBundle,
  buildSceneTree,
  getLocationPath,
  linkEntryToScene,
  removeSceneBranch,
  reorderScenes,
  sortScenes,
  unlinkEntryFromScene,
} from './sceneTree'
import type { Entry } from './store'

describe('sceneTree', () => {
  const entries: Entry[] = [
    { id: 'ov', kind: '概览', name: '模组概览', text: '概览' },
    { id: 'loc1', kind: '地点', name: '焦盘实验室', text: '实验室' },
    { id: 'loc2', kind: '地点', name: '地下室', text: '子地点', links: [{ to: 'loc1', label: '子地点位于' }] },
    { id: 'npc1', kind: '人物', name: '德林穆恩', text: '学者' },
    { id: 'item1', kind: '宝藏与物品', name: '耳塞', text: '防护耳塞', links: [{ to: 'loc1', label: '位于' }] },
    { id: 'item2', kind: '宝藏与物品', name: '铜钥匙', text: '钥匙' },
    { id: 'clue1', kind: '传闻与线索', name: '残缺手稿', text: '手稿线索' },
    { id: 'orphan', kind: '怪物', name: '游荡幽灵', text: '未关联任何场景' },
    {
      id: 'ev1',
      kind: '事件',
      name: '装置启动',
      order: 1,
      text: '启动瞬间',
      links: [{ to: 'sc1', label: '属于场景' }],
    },
    {
      id: 'ev2',
      kind: '事件',
      name: '电弧失控',
      order: 2,
      text: '并发事件A',
      links: [{ to: 'sc1', label: '属于场景' }],
    },
    {
      id: 'ev3',
      kind: '事件',
      name: '警报拉响',
      order: 2,
      text: '并发事件B',
      links: [
        { to: 'sc1', label: '属于场景' },
        { to: 'clue1', label: '线索或秘密' },
      ],
    },
    {
      id: 'sc1',
      kind: '场景',
      name: '别给我装相',
      page: 8,
      text: '德林穆恩拿出铜钥匙。',
      links: [
        { to: 'loc1', label: '发生于' },
        { to: 'npc1', label: '在场' },
      ],
      branches: [{ to: 'sc2', label: '离开实验室' }],
    },
    {
      id: 'sc2',
      kind: '场景',
      name: '街头逃亡',
      page: 3,
      text: '无地点',
    },
  ]

  it('sorts scenes by order first and falls back to page', () => {
    const sorted = sortScenes([
      entries.find((e) => e.id === 'sc1')!,
      entries.find((e) => e.id === 'sc2')!,
    ])
    expect(sorted.map((s) => s.id)).toEqual(['sc2', 'sc1'])

    const withOrder = sortScenes([
      { ...entries.find((e) => e.id === 'sc1')!, order: 1 },
      { ...entries.find((e) => e.id === 'sc2')!, order: 2 },
    ])
    expect(withOrder.map((s) => s.id)).toEqual(['sc1', 'sc2'])
  })

  it('aggregates 地点>场景>事件 with parallel lanes, 2-hop location items and unlinked mentions', () => {
    const sc1 = entries.find((e) => e.id === 'sc1')!
    const bundle = buildSceneBundle(entries, sc1)

    expect(bundle.locations.map((l) => l.name)).toEqual(['焦盘实验室'])
    expect(bundle.eventLanes).toHaveLength(2)
    expect(bundle.eventLanes[0].order).toBe(1)
    expect(bundle.eventLanes[0].events).toHaveLength(1)
    expect(bundle.eventLanes[1].order).toBe(2)
    expect(bundle.eventLanes[1].events.map((e) => e.entry.name)).toEqual(['电弧失控', '警报拉响'])

    const people = bundle.entityGroups.find((g) => g.key === 'people')
    const objects = bundle.entityGroups.find((g) => g.key === 'objects')
    const clues = bundle.entityGroups.find((g) => g.key === 'clues')
    expect(people?.items[0]).toMatchObject({ layer: 'scene', entry: { name: '德林穆恩' } })
    expect(objects?.items[0]).toMatchObject({
      layer: 'location',
      via: '焦盘实验室',
      entry: { name: '耳塞' },
    })
    expect(clues?.items[0]).toMatchObject({
      layer: 'event',
      via: '警报拉响',
      entry: { name: '残缺手稿' },
    })

    expect(bundle.unlinkedMentions.map((e) => e.name)).toEqual(['铜钥匙'])
    expect(bundle.branches[0].to.id).toBe('sc2')
  })

  it('builds location groups and tracks unassigned entries', () => {
    const tree = buildSceneTree(entries)
    expect(tree.overview.map((e) => e.id)).toEqual(['ov'])
    expect(tree.groups.find((g) => g.location?.id === 'loc1')?.scenes.map((s) => s.id)).toEqual([
      'sc1',
    ])
    expect(tree.groups.find((g) => g.location === null)?.scenes.map((s) => s.id)).toEqual(['sc2'])
    expect(tree.unassigned.map((e) => e.name)).toEqual(['铜钥匙', '游荡幽灵'])
  })

  it('links an entry to a scene without duplicates', () => {
    const once = linkEntryToScene(entries, 'sc1', 'item2')
    const twice = linkEntryToScene(once, 'sc1', 'item2')
    const sc1 = twice.find((e) => e.id === 'sc1')!
    expect(sc1.links?.filter((l) => l.to === 'item2')).toEqual([
      { to: 'item2', label: '可互动' },
    ])
  })

  it('reorders scenes sequentially via reorderScenes', () => {
    const next = reorderScenes(entries, ['sc2', 'sc1'])
    expect(next.find((e) => e.id === 'sc2')?.order).toBe(1)
    expect(next.find((e) => e.id === 'sc1')?.order).toBe(2)
    expect(next.find((e) => e.id === 'ev1')?.order).toBe(1)
  })

  it('resolves nested location paths and builds nested locationTree', () => {
    const withChildScene: Entry[] = [
      ...entries,
      { id: 'sc3', kind: '场景', name: '地下室探查', page: 9, text: '进入地下室', links: [{ to: 'loc2', label: '发生于' }] },
    ]
    expect(getLocationPath(withChildScene, 'loc2').map((l) => l.name)).toEqual([
      '焦盘实验室',
      '地下室',
    ])
    const tree = buildSceneTree(withChildScene)
    const root = tree.locationTree.find((n) => n.location?.id === 'loc1')
    expect(root?.scenes.map((s) => s.id)).toEqual(['sc1'])
    expect(root?.children.find((c) => c.location?.id === 'loc2')?.scenes.map((s) => s.id)).toEqual([
      'sc3',
    ])
  })

  it('unlinks entries bidirectionally and manages scene branches cleanly', () => {
    const unlinked = unlinkEntryFromScene(entries, 'sc1', 'ev1')
    expect(unlinked.find((e) => e.id === 'ev1')?.links).toEqual([])
    expect(unlinked.find((e) => e.id === 'sc1')?.links?.some((l) => l.to === 'ev1')).toBe(false)

    const withBranch = addSceneBranch(entries, 'sc1', 'loc1', '返回实验室')
    expect(withBranch.find((e) => e.id === 'sc1')?.branches).toHaveLength(2)
    const removed = removeSceneBranch(withBranch, 'sc1', 1)
    expect(removed.find((e) => e.id === 'sc1')?.branches).toHaveLength(1)
  })
})
