import { it, expect } from 'vitest'
import {
  adjustVitals,
  uniqueFighterName,
  enrich,
  sheetStats,
  entryStats,
  rollScore,
} from './combatData'
import type { Combatant } from './types'
const m = { id: 'module', title: 'Trial', system: 'dnd' as const, entries: [] }
const entry = { id: 'a', name: 'A', kind: '人物', text: '', templateName: 'Scout' }
it('uses free instance labels and absorbs damage before healing normal HP', () => {
  expect(uniqueFighterName('Spy', [{ name: 'Spy' }, { name: 'Spy · 3' }])).toBe('Spy · 2')
  expect(adjustVitals(12, 4, 18, -6)).toEqual({ hp: 10, temp_hp: 0 })
  expect(adjustVitals(12, 4, 18, -3)).toEqual({ hp: 12, temp_hp: 1 })
  expect(adjustVitals(10, 0, 18, 12)).toEqual({ hp: 18, temp_hp: 0 })
})
it('applies module overrides before edition-specific defaults', () => {
  expect(
    entryStats(m, { ...entry, numbers: '生命值：27（5d8+5）\n护甲等级：18\n敏捷12（+1）' })
  ).toMatchObject({ hp: 27, ac: 18, modifier: 1 })
  expect(entryStats(m, entry)).toMatchObject({ hp: 16, ac: 13, modifier: 2 })
  expect(entryStats(m, { ...entry, statSource: '2024' }).hp).toBeUndefined()
  expect(entryStats({ ...m, system: 'coc' }, entry).hp).toBeUndefined()
})
it('prefers explicit inline HP to a profile and reads temporary HP', () => {
  expect(entryStats(m, { ...entry, templateName: '密探', numbers: 'AC 12 HP 18' })).toMatchObject({
    hp: 18,
    ac: 12,
  })
  expect(sheetStats({ hp_temp: 4 })).toMatchObject({ temp_hp: 4 })
})
it('keeps existing manual values, including zero, and ignores duplicate names', () => {
  const old = { name: 'A', hp: 0, score: 1 } as Combatant
  const a = { name: 'A', origin: 'a', hp: 16, ac: 13 }
  expect(enrich(old, [a])).toMatchObject({ hp: 0, score: 1, ac: 13 })
  expect(enrich(old, [a, { ...a, origin: 'b' }])).toEqual(old)
  expect(enrich({ ...old, origin: 'b' }, [a])).toEqual({ ...old, origin: 'b' })
})
it('reads sheet values and rolls an actual initiative within the right bounds', () => {
  expect(sheetStats({ hp_current: 0, hp_max: 25, dexterity: 14, ac: 13 })).toMatchObject({
    hp: 0,
    max_hp: 25,
    modifier: 2,
    ac: 13,
  })
  const score = rollScore(3)
  expect(score).toBeGreaterThanOrEqual(4)
  expect(score).toBeLessThanOrEqual(23)
})
