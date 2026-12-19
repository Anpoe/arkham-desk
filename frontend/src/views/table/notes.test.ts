import { mergeParsed } from './notes'
import { expect, it } from 'vitest'
import { resolveLinks, removeNote, related } from './notes'
import type { Entry } from './store'
const a: Entry = {
  name: '林',
  id: 'x',
  kind: '人物',
  text: '',
  links: [{ to: '塔', label: '值守' }],
  branches: [{ to: '塔', label: '调查' }],
}
const b: Entry = { name: '塔', id: 'y', kind: '地点', text: '' }
it('resolves cross-document names to stable IDs and keeps branches separate', () => {
  const list = resolveLinks([], [a, b])
  expect(list[0].branches?.[0].to).toBe('y')
  list[1].name = '北岬'
  expect(related(list, list[1]).map((r) => r.label)).toEqual(['值守'])
  expect(removeNote(list, 'y')[0]).toMatchObject({ links: [], branches: [] })
})
it('does not guess ambiguous references', () => {
  expect(resolveLinks([b], [a, { ...b, id: 'z' }])[0].links).toEqual([])
})

it('resolves explicit links without inferring locations or relationships', () => {
  const pair = [
    { ...a, name: '杰姆', text: '詹妮·佩里的恋人', links: undefined },
    { ...a, id: 'j', name: '詹妮 • 佩里', links: undefined },
  ]
  const data = resolveLinks([], [...pair, { ...b, kind: '场景', name: '204房凶案现场' }])
  expect(data[0].links).toBeUndefined()
  expect(data).toHaveLength(3)
  expect(
    resolveLinks([], [{ ...pair[0], links: [{ to: '詹妮·佩里', label: '恋人' }] }, pair[1]])[0]
      .links
  ).toEqual([{ to: 'j', label: '恋人' }])
})

it('merges repeated generated entities before resolving links', () => {
  const a = { id: 'a', kind: '人物', name: '韦恩', text: '住户', page: 1 }
  const b = { ...a, id: 'b', text: '职员', page: 2, secret: true }
  const merged = mergeParsed([a, b])
  expect(merged).toHaveLength(1)
  expect(merged[0].text).toContain('职员')
  expect(merged[0].secret).toBe(true)
  expect(a.text).toBe('住户')
})

it('matches a typed reference only within that kind and reports ambiguous names', () => {
  const unresolved: string[] = []
  const [row] = resolveLinks(
    [],
    [
      {
        ...a,
        branches: undefined,
        links: [
          { to: '线索：塔', label: '发现' },
          { to: '线索：线索：塔', label: '发现' },
          { to: '塔', label: '抵达' },
        ],
      },
      b,
      { ...b, id: 'clue', kind: '线索' },
    ],
    unresolved
  )
  expect(row.links).toEqual([{ to: 'clue', label: '发现' }])
  expect(unresolved).toEqual(['关联 · 林 → 塔（抵达，同名目标）'])
})
it('keeps repeated events distinct across dates', () => {
  const event = { ...b, kind: '事件', when: '第一天', order: 1 }
  expect(mergeParsed([event, { ...event, id: 'tomorrow', when: '第二天', order: 2 }])).toHaveLength(
    2
  )
})
it('preserves separate physical copies and keeps evidence across repeated mentions', () => {
  const book = { id: '1', kind: '物品', name: '日记', text: '原本', page: 2 }
  const rows = mergeParsed([
    book,
    { ...book, id: '2', text: '手抄本' },
    { ...book, id: '3', page: 7, quote: '原本' },
  ])
  expect(rows).toHaveLength(2)
  expect(rows[0].pages).toEqual([2, 7])
  expect(rows[0].sources?.[1]).toMatchObject({ page: 7, quote: '原本' })
})
it('uses the relationship to distinguish a location and an organization only when explicit', () => {
  const [person] = resolveLinks(
    [],
    [{ ...a, links: [{ to: '塔', label: '工作地点' }] }, b, { ...b, id: 'org', kind: '组织' }]
  )
  expect(person.links?.[0].to).toBe('y')
  expect(person.branches).toEqual([])
})
it('does not merge unrelated local documents or different ordered events', () => {
  const e = { ...b, kind: '事件', when: '早晨', order: 2 }
  expect(mergeParsed([e, { ...e, order: 3 }])).toHaveLength(2)
  expect(
    mergeParsed(['一', '二'].map((title) => ({ ...a, sources: [{ title, page: 2 }] })))
  ).toHaveLength(2)
})
it('adds facts from review without changing the original prose, resolves references and cleans up', () => {
  const fact = { label: '所有者', text: '林', quote: '林的钥匙', page: 2, related: ['林'] }
  const item = { ...b, kind: '物品', name: '钥匙', text: '钥匙正文', page: 1 }
  const supplement = {
    ...item,
    id: 's',
    text: '林的钥匙',
    page: 2,
    quote: fact.quote,
    facts: [fact],
  }
  const merged = mergeParsed([item, a], [supplement, supplement])
  expect(merged).toHaveLength(2)
  expect(merged[0]).toMatchObject({ text: '钥匙正文', facts: [fact], pages: [1, 2] })
  const linked = resolveLinks([], merged)
  expect(linked[0].facts?.[0].related).toEqual(['x'])
  expect(removeNote(linked, 'x')[0].facts?.[0].related).toEqual([])
})

it('keeps local source identity when only the supplement has a reference title', () => {
  const local = { ...a, bookId: '' }
  const proof = { ...a, id: 'p', bookId: '', sources: [{ title: '原文', page: 3 }] }
  expect(mergeParsed([local], [proof])).toMatchObject([{ id: 'x', pages: [3] }])
  expect(mergeParsed([local], [{ ...proof, bookId: 'other' }])).toHaveLength(2)
})

it('accumulates same-source passages and reviewed quotations before resolving cross-page links', () => {
  const first = { ...b, text: '临河', page: 1 }
  const later = { ...b, id: 'second', text: '有暗门', page: 2 }
  const proof = { ...later, id: 'extra', text: '暗门通向水井', page: 4 }
  const merged = mergeParsed([a, first, later], [proof, proof])
  expect(merged).toHaveLength(2)
  expect(merged[1].text).toBe('临河\n【第2页】有暗门\n【第4页】暗门通向水井')
  expect(resolveLinks([], merged)[0].links?.[0].to).toBe(b.id)
})
