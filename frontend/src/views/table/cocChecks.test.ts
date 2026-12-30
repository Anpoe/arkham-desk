import { expect, it } from 'vitest'
import { fromSheet } from './playHelpers'
import { cocChecks, type Card } from './sheet'

it('读取当前角色的技能和已命名专长，保留零值并排除其他数值', () => {
  const card = {
    name: '调查员',
    data: {
      sk_spot_hidden: 63,
      sk_cthulhu_mythos: 0,
      science_1_name: '物理',
      science_1: 45,
      science_2_name: '',
      science_2: 1,
      strength: 60,
    },
    computed: { sk_spot_hidden_half: 31 },
  } as unknown as Card
  const actor = fromSheet('coc', card)
  expect(actor.stats['科学（物理）']).toBe(45)
  expect(actor.link?.stats['科学（物理）']).toBe(45)
  actor.stats.侦查 = 67
  expect(cocChecks(actor, card).map(({ name, value }) => [name, value])).toEqual([
    ['侦查', 67],
    ['科学（物理）', 45],
    ['克苏鲁神话', 0],
  ])
})
