import { expect, it } from 'vitest'
import { names } from './PreparationNames'
it('uses parent context and extends colliding markers without depending on order', () => {
  const entries = [
    { id: '12345a', kind: 'place', label: '岛', parent: null },
    { id: '12345b', kind: 'place', label: '岛', parent: null },
    { id: 'abcdef', kind: 'scene', label: '塔', parent: '12345a' },
    { id: 'abcdeg', kind: 'scene', label: '塔', parent: '12345a' },
    { id: 'abcdefg', kind: 'scene', label: '塔', parent: '12345b' },
  ]
  const a = names(entries),
    b = names([...entries].reverse())
  expect(new Set(entries.map((x) => a(x.id))).size).toBe(entries.length)
  for (const o of entries) expect(a(o.id)).toBe(b(o.id))
  expect(a('abcdefg')).toBe('岛 · #12345b / 塔')
  expect(a('abcdef')).toBe('岛 · #12345a / 塔 · #abcdef')
  expect(a('missing')).toBe('')
})
