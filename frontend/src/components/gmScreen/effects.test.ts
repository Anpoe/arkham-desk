import { expect, it } from 'vitest'
import { activeEffects, pack, readEffects } from './effects'
import { nextTurn, previousTurn, markActed } from './initiative'
import { initiativeState, initiativeConfig } from './types'
const conditions = pack([
  ['blinded', 2, 0],
  ['@寒冷,缓速', 1, 0],
  ['poisoned', 0, 0],
])
const start = initiativeState(
  {
    entries: [{ id: 'a' }, { id: 'b', conditions, acted: false }],
    turn: 0,
    round: 1,
  },
  initiativeConfig({})
)
it('ticks only the next actor and rewinds through expiry', () => {
  const one = nextTurn(start)
  expect(activeEffects(one.entries[1].conditions)).toEqual([
    ['blinded', 2, 1],
    ['poisoned', 0, 0],
  ])
  const two = nextTurn(one)
  expect(two.entries).toEqual(one.entries)
  const end = nextTurn(two)
  expect(activeEffects(end.entries[1].conditions)).toEqual([['poisoned', 0, 0]])
  expect(previousTurn(end)).toEqual(two)
  expect(previousTurn(one)).toEqual(start)
  expect(previousTurn(start)).toEqual(start)
})
it('supports legacy names and reversible side actions', () => {
  expect(pack(readEffects('poisoned,blinded'))).toBe('poisoned,blinded')
  const acted = markActed(start, [], 'b', true)
  expect(activeEffects(acted.entries[1].conditions)).toHaveLength(2)
  expect(markActed(acted, [], 'b', true)).toEqual(acted)
  expect(markActed(acted, [], 'b', false)).toEqual(start)
})
