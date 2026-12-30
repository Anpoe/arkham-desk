import { expect, it } from 'vitest'
import { fork } from './playHelpers'
import type { Session } from './store'
import { backpack, type TableProp } from './tableProps'
import { applyHostReply } from './useCodexHost'

const watch: TableProp = {
  id: 'short',
  origin: 'receive',
  owner: 'a',
  name: '银质怀表',
  description: '短链',
  template: 'item-v1',
  art: { id: 'front', digest: 'a'.repeat(64), kind: 'gallery' },
}
const second = { ...watch, id: 'long', description: '长链' }
const old: Session = {
  id: 's',
  title: '失踪钟表匠',
  moduleId: 'm',
  mode: 'solo',
  state: {
    actors: [
      { id: 'a', name: '甲', stats: {}, items: ['银质怀表'] },
      { id: 'b', name: '乙', stats: {}, items: [] },
    ],
    scene: '钟楼',
    time: '',
    known: [],
    goals: [],
  },
  turns: [],
}

function pending(s: Session, event: string): Session {
  return {
    ...s,
    hostPending: event,
    turns: [
      ...s.turns,
      { role: 'user', text: event, hostEvent: event, hostKind: 'action', before: s.state },
    ],
  }
}
const receive = {
  event: 'receive',
  text: '收到两枚怀表',
  clues: [],
  propChanges: [{ grant: watch }, { grant: second }],
}
const move = {
  event: 'move',
  text: '交给乙',
  clues: [],
  propChanges: [{ id: 'short', before: 'a', owner: 'b' }],
}

it('keeps the original untracked watch and resolves only the selected instance across a fork', () => {
  const initial = applyHostReply(pending(old, 'receive'), receive)
  expect(old.state.props).toBeUndefined()
  expect(initial.turns[1].propIds).toEqual(['short', 'long'])
  const next = applyHostReply(pending(initial, 'move'), move)
  const restored: Session = JSON.parse(JSON.stringify(next))
  const { actors, props } = restored.state
  expect(restored.turns[3].propIds).toEqual(['short'])
  expect(actors[0].items).toEqual(['银质怀表'])
  expect(backpack(actors[0], props).items).toEqual(['银质怀表', '银质怀表 · 长链'])
  expect(backpack(actors[1], props).items).toEqual(['银质怀表 · 短链'])
  expect(props).toEqual([{ ...watch, owner: 'b', version: 'move' }, second])
  const branch = fork(restored, 2, restored.turns[2].before!)
  expect(branch.state.props).toEqual([watch, second])
  expect(branch.turns).toEqual(initial.turns)
  expect(fork(restored, 0, restored.turns[0].before!).state.props).toBeUndefined()
})

it('rejects stale, duplicate and partial transfers without touching the snapshot', () => {
  const initial = applyHostReply(pending(old, 'receive'), receive)
  const queued = pending(initial, 'move')
  for (const invalid of [{ id: '不存在' }, { owner: 'c' }, { before: 'b' }, {}]) {
    const propChanges = [...move.propChanges, { ...move.propChanges[0], ...invalid }]
    expect(() => applyHostReply(queued, { ...move, propChanges })).toThrow()
    expect(queued.state.props).toEqual([watch, second])
  }
  expect(() => applyHostReply(initial, receive)).toThrow()
  expect(() => applyHostReply(pending(initial, 'receive'), receive)).toThrow()
  expect(() => applyHostReply(pending(old, 'move'), { ...receive, event: 'move' })).toThrow()
  const moved = applyHostReply(queued, move)
  expect(() => applyHostReply(pending(moved, 'again'), { ...move, event: 'again' })).toThrow()
})
