import { expect, it } from 'vitest'
import { fromSheet } from './playHelpers'
import { compatible, mergeSheet, type Card } from './sheet'
const c = {
  id: '1',
  name: '张',
  schema_ref: 'call-of-cthulhu-7e',
  data: {
    occupation: { name: '医生' },
    sk_spot_hidden: 71,
    hp_current: 0,
    gear: [{ name: '药品' }],
  },
} as Card
it('binds structured fields and refreshes unmodified values only', () => {
  const a = fromSheet('coc', c)
  expect(a.stats).toMatchObject({ HP: 0, 侦查: 71 })
  expect(a.persona).toContain('医生')
  expect(a.items).toEqual(['药品'])
  const b = fromSheet('coc', {
    ...c,
    data: { sk_spot_hidden: 79, hp_current: 10, gear: [{ name: '药品' }, { name: '绳' }] },
  })
  const merged = mergeSheet({ ...a, stats: { ...a.stats, HP: 3 }, items: ['信'] }, b)
  expect(merged.stats).toMatchObject({ HP: 3, 侦查: 79 })
  expect(merged.items).toEqual(['绳', '信'])
  expect(merged.id).toBe(a.id)
  expect(compatible('dnd', c.schema_ref)).toBe(false)
})
it('resolves class, spells and stack quantities', () => {
  const a = fromSheet('dnd', {
    ...c,
    schema_ref: 'dnd-5e-2014',
    data: {
      klass: { _ref: 'k' },
      equipment: [{ _ref: 'e', _per: { qty: 2 } }],
      spells: [{ _ref: 's' }],
    },
    computed: { skill_perception: 5, armor_class: 16 },
    entries: { k: { name: '法师' }, e: { name: '火把' }, s: { name: '光亮术' } },
  })
  expect(a.stats).toMatchObject({ AC: 16, 察觉: 5 })
  expect(a.link?.sections.法术).toBe('光亮术')
  expect(a.items).toEqual(['火把 × 2'])
  expect(a.persona).toBe('法师')
})
