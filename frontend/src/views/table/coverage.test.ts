import { expect, it } from 'vitest'
import { coveragePlan, needsCoverageReview } from './coverage'
import type { Entry } from './store'

it('checks planned entries, untyped links and branches once in the best local source', () => {
  const index = [
    { kind: '地点', name: '伊斯梅里图书馆', aliases: ['书馆'], standalone: true },
    { kind: '派系', name: '公会', aliases: [], standalone: false },
    { kind: '人物', name: '德林穆恩', aliases: ['德林'], standalone: true },
    { kind: '地点', name: '异章城堡', aliases: [], standalone: true },
    { kind: '地点', name: '焦盘', aliases: [], standalone: true },
  ]
  const rows: Entry[] = [
    {
      id: '1',
      kind: '人物',
      name: '德林',
      bookId: 'a',
      text: '',
      links: ['书馆', '地点：伊斯梅里图书馆', '《园艺疗法》', '无法确认'].map((to) => ({
        to,
        label: '知道',
      })),
      branches: [{ to: '结局:离开', label: '成功' }],
    },
  ]
  expect(
    coveragePlan(index, rows, [
      { bookId: 'a', text: '德林在书馆见公会，离开焦盘' },
      { bookId: 'a', text: '书馆有《园艺疗法》，书馆开放' },
      { bookId: 'b', text: '离开' },
    ])
  ).toEqual([
    { i: 0, names: ['离开', '焦盘'] },
    { i: 1, names: ['伊斯梅里图书馆', '《园艺疗法》'] },
  ])
})
it('batches missing CoC clues and skips existing names', () => {
  const index = Array.from({ length: 10 }, (_, i) => ({
    kind: '线索',
    name: '线索' + i,
    aliases: [],
    standalone: true,
  }))
  const parts = [{ text: index.map((e) => e.name).join(' ') }]
  expect(
    coveragePlan(index, [{ id: '1', kind: '线索', name: '线索0', text: '' }], parts).map(
      (b) => b.names.length
    )
  ).toEqual([8, 1])
})

it('rechecks a completed opening batch missing a prose dice table and several indexed targets', () => {
  const rows = ['人物', '概览', '任务', '导入'].map((kind) => ({
    kind,
    name: kind,
    id: kind,
    text: '正文',
  }))
  const index = ['古鲁部族', '书馆', '密探', '思想捕捉瓶'].map((name) => ({
    kind: '人物',
    name,
    aliases: [],
    standalone: true,
  }))
  expect(needsCoverageReview('用骰子从下表中选择一个雇主', rows, [], 'dnd')).toBe(true)
  expect(
    needsCoverageReview('甲'.repeat(1300) + '古鲁部族书馆密探思想捕捉瓶', rows, index, 'coc')
  ).toBe(true)
  expect(needsCoverageReview('甲'.repeat(1300), rows, index, 'coc')).toBe(false)
})
