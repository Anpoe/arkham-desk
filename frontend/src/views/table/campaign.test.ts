import { expect, it } from 'vitest'
import {
  bookUnits,
  detect,
  makeChapters,
  chapterOrder,
  globalNames,
  scanParts,
  campaignMap,
} from './campaign'
import { reference, sharedUpdates, storyChoices } from './story'
import type { Module } from './store'

const original: Module = {
  id: 'source',
  title: '旧城',
  system: 'coc',
  entries: [],
  pdfRef: { path: 'books/a.pdf', title: 'a.pdf' },
}
let n = 0
const uid = () => String(++n)
it('retains skipped PDF page numbers and bindings, and rejects overlapping ranges', () => {
  const source = '【第3页】\n前言\n\n【第5页】\n第一章 城堡\n\n【第8页】\n第二章 钟楼'
  const m = { ...original, source }
  const { units } = bookUnits(source)
  const cuts = detect(units, '')
  expect(cuts.map((c) => c.start)).toEqual([3, 5, 8])
  const chapters = makeChapters(m, undefined, 's', cuts, [], uid)
  expect(chapters.map((c) => c.source).join('')).toBe(source)
  expect(chapters[1].pdfRef).toEqual(m.pdfRef)
  expect(chapters[2].source).toMatch(/^【第8页】/)
  expect(() => makeChapters(m, undefined, 's', [cuts[0], cuts[2], cuts[1]], [], uid)).toThrow()
  expect(() =>
    makeChapters(m, undefined, 's', [cuts[0], { start: 4, name: 'x' }], [], uid)
  ).toThrow()
})
it('uses the original library book and a distinct page range per chapter', () => {
  const text = '【第12页】\n第一章 码头\n【第45页】\n第二章 船舱'
  const doc = { id: 'book', title: '远航', text, first: 12, last: 45 }
  const chapters = makeChapters(original, doc, 's', detect(bookUnits(text).units, ''), [], uid)
  expect(chapters[1].documents).toEqual([{ ...doc, first: 45, text: '【第45页】\n第二章 船舱' }])
  expect(chapters[1].source).toBeUndefined()
  expect(chapters[1].pdfRef).toBeUndefined()
})
it('retains CRLFs, Markdown headings and bounded scan requests', () => {
  const source = '# 开场\r\n\r\n' + '字'.repeat(63000) + '\r\n## 结局\r\n结束'
  const { units } = bookUnits(source)
  const cuts = detect(units, '')
  expect(cuts.map((c) => c.start)).toEqual([1, 4])
  expect(
    makeChapters({ ...original, source }, undefined, 's', cuts, [], uid)
      .map((c) => c.source)
      .join('')
  ).toBe(source)
  expect(scanParts(units).every((p) => p.length <= 30000)).toBe(true)
})
it('keeps chapter-specific information when a shared identity changes', () => {
  const first = {
    ...original,
    id: 'a',
    storyId: 's',
    entries: [
      {
        id: 'npc',
        kind: '人物',
        name: '琳',
        text: '海边',
        goal: '失踪',
        identity: '医生',
        facts: [{ label: 'x', text: 'y' }],
      },
    ],
  }
  const second = { ...original, id: 'b', storyId: 's' }
  const item = reference(storyChoices(second, [first])[0], 'e', true)
  expect(item.text).toBe('')
  expect(item.goal).toBeUndefined()
  const b = { ...second, entries: [item] }
  expect(sharedUpdates([first, b], { ...b, entries: [{ ...item, goal: '复仇' }] }, true)).toEqual(
    []
  )
  const [updated] = sharedUpdates(
    [first, b],
    { ...b, entries: [{ ...item, identity: '教授', goal: '复仇', text: '医院' }] },
    true
  )
  expect(updated.entries[0]).toEqual({ ...first.entries[0], identity: '教授' })
  const story = { id: 's', name: '战役', campaign: true, order: ['a', 'b'] }
  expect(chapterOrder(story, [b, first])).toEqual([first, b])
  expect(campaignMap(story, [first, b])[1].links).toMatchObject([{ to: 'a', label: '琳' }])
  expect(globalNames([first, b])).toHaveLength(1)
})
