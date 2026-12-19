import { expect, it } from 'vitest'
import { countSpells, spellLimits } from './spellLimits'

it('distinguishes known, daily preparation, and revised prepared totals', () => {
  const old = 'dnd-5e-2014',
    revised = 'dnd-5e-2024'
  expect(spellLimits(old, '术士', '', 4, 4)).toMatchObject({ cantrips: 5, spells: 5, known: true })
  expect(spellLimits(revised, '术士', '', 4, 4)).toMatchObject({
    cantrips: 5,
    spells: 7,
    known: false,
    daily: false,
  })
  expect(spellLimits(old, '牧师', '', 4, 3)?.spells).toBe(7)
  expect(spellLimits(old, '法师', '', 1, -2)).toMatchObject({ book: true, daily: true, spells: 1 })
  expect(spellLimits(revised, '法师', '', 20, 5)?.spells).toBe(25)
  expect(spellLimits(old, '圣武士', '', 1, 3)?.spells).toBe(0)
  expect(spellLimits(old, '奇械师', '', 5, 3)?.spells).toBe(5)
  expect(spellLimits(revised, '游侠', '', 1, 3)?.spells).toBe(2)
  expect(spellLimits(old, '战士', '奥法骑士', 3, 3)?.spells).toBe(3)
  expect(spellLimits(old, '战士', '', 3, 3)).toBeUndefined()
})

it('counts each extra once and leaves unprepared book entries out of the daily total', () => {
  const rows = [
    { level: 0 },
    { level: 1, _per: { learnedFrom: '职业', prepared: true } },
    { level: 2, _per: { learnedFrom: '法师' } },
    { level: 0, _per: { learnedFrom: '种族' } },
    { level: 2, _per: { learnedFrom: '专长', prepared: true } },
    { level: 2, _per: { alwaysPrepared: true, grantedBy: '特性', prepared: true } },
    { level: 1, _per: { grantedBy: '特性' } },
  ]
  expect(
    countSpells(
      rows,
      (r) => Number(r.level),
      () => '',
      ['法师']
    )
  ).toEqual({ cantrips: 1, leveled: 2, prepared: 1, extra: 4 })
})
