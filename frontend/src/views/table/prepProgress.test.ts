import { expect, it } from 'vitest'
import {
  divide,
  prepTasks,
  proofTasks,
  needsProof,
  qualityIssues,
  reconcile,
  previewEntries,
  sourceKey,
  type Progress,
} from './prepProgress'

it('recursively shrinks failed work below 3000 without losing text or page numbers', () => {
  const original = '【第4页】' + '甲'.repeat(5800) + '\n【第5页】尾声'
  let parts = [original]
  for (let i = 0; i < 5; i++) parts = parts.flatMap(divide)
  expect(parts.every((p) => p.length <= 1200 && p.startsWith('【第'))).toBe(true)
  expect(parts.join('').replaceAll('【第4页】', '')).toBe(original.slice(5))
  expect(divide('短文')).toEqual(['短文'])
})

it('runs one all-tools pass per section', () => {
  const p = { bookId: 'doc', text: '正文'.repeat(7000), title: '卷一' }
  const tasks = prepTasks([p])
  expect(tasks.map((t) => t.focus)).toEqual(['all'])
  expect(tasks.every((t) => t.text === p.text)).toBe(true)
  expect(prepTasks([{ ...p, text: '开场' }]).map((t) => t.focus)).toEqual(['all'])
})
it('checks for missing events, relationships, and disclosure without requesting irrelevant types', () => {
  const e = { kind: '事件', name: '来访', text: '到访', id: 'e' }
  expect(qualityIssues('时间线', [e])).toEqual([])
  expect(needsProof('时间线', [{ ...e, kind: '时间线' }])).toBe(true)
  expect(needsProof('时间线', [{ ...e, order: 1, when: '黎明' }])).toBe(false)
  expect(needsProof('正文', [{ ...e, kind: '概览' }])).toBe(false)
  expect(needsProof('正文', [{ ...e, kind: '地点' }])).toBe(false)
})
it('preserves manual edits and deletions without freezing preview relationships', () => {
  const a = { id: 'a', kind: '人物', name: '甲', text: '旧', links: [{ to: '塔', label: '前往' }] }
  const b = { id: 'b', kind: '地点', name: '塔', text: '塔' }
  const job = { rows: [[a]], supplements: [] } as unknown as Progress
  job.preview = previewEntries(job)
  const m = {
    id: 'm',
    title: '模组',
    system: 'coc' as const,
    entries: [{ ...job.preview[0], text: '手工' }],
    prep: job,
  }
  job.rows.push([b])
  const next = previewEntries(job)
  expect(reconcile(m, next)[0]).toMatchObject({ text: '手工', links: [{ to: 'b' }] })
  job.preview = next
  expect(reconcile({ ...m, entries: [next[0]] }, next)[0].links).toEqual([])
  expect(sourceKey(m, {}, [])).toEqual(sourceKey(m, { global: { 语气: '冒险' } }, []))
  expect(needsProof('正文', [a], [a, b])).toBe(false)
})

it('covers every source interval in a large campaign without a user size choice', async () => {
  const { sources } = await import('./moduleResources')
  const text = Array.from(
    { length: 120 },
    (_, i) => '【第' + (i + 1) + '页】' + '调查线索。'.repeat(1300) + '\n'
  ).join('')
  const parts = sources({ id: 'long', title: '跨国战役', system: 'coc', entries: [], source: text })
  expect(parts.length).toBeGreaterThan(30)
  // Only page markers repeat when a single page exceeds the section limit.
  const body = (s: string) => s.replace(/【第\d+页】/g, '')
  expect(parts.map((p) => body(p.text)).join('')).toBe(body(text))
  expect(parts.every((p) => /^【第\d+页】/.test(p.text))).toBe(true)
  const tasks = prepTasks(parts)
  for (const [i, p] of parts.entries()) {
    expect(p.text.length).toBeLessThanOrEqual(6000)
    expect(tasks.filter((t) => t.group === i).map((t) => t.focus)).toEqual(['all'])
  }
})
it('keeps fact edits without losing newly discovered facts', () => {
  const old = { label: '线索', text: '古书' }
  const entry = { id: '1', kind: '地点', name: '塔', text: '正文', facts: [old] }
  const prep = { preview: [entry] } as unknown as Progress
  const extra = { label: '线索', text: '笔记' }
  const manual = { ...old, text: '手改' }
  const m = {
    id: 'm',
    title: '模组',
    system: 'coc' as const,
    entries: [{ ...entry, facts: [manual] }],
    prep,
  }
  expect(reconcile(m, [{ ...entry, facts: [old, extra] }])[0].facts).toEqual([manual, extra])
})

it('covers each source once in proof passes, preserving its original group', () => {
  const a = {
    title: 'A',
    bookId: 'book',
    text: '【第1页】' + '甲'.repeat(4000) + '\n【第2页】' + '乙'.repeat(3000),
  }
  const b = { ...a, title: 'B', text: '结束' }
  const tasks = proofTasks([a, b])
  expect(tasks.map((t) => t.group)).toEqual([0, 0, 1])
  expect(tasks.map((t) => t.text).join('')).toBe(a.text + b.text)
})

it('uses D&D 5e categories and quality checks without affecting CoC', () => {
  const monster = { id: 'm1', kind: '怪物', name: '地精', text: 'CR 1/4, AC 15, HP 7' }
  const loot = {
    id: 'i1',
    kind: '宝藏与物品',
    name: '疗伤药水',
    text: '恢复 2d4+2 生命值',
    tags: ['消耗品', '魔法物品'],
  }
  const table = { id: 't1', kind: '随机表', name: '道路漫游表', text: '1d6...' }
  expect(qualityIssues('挑战等级 1/4 魔法物品', [monster], [monster], 'dnd')).toEqual([
    '请核对宝藏与物品',
  ])
  expect(
    qualityIssues('挑战等级 1/4 魔法物品', [monster, loot, table], [monster, loot, table], 'dnd')
  ).toEqual([])
  expect(needsProof('任务钩子', [monster], [monster], 'dnd')).toBe(true)
  expect(
    sourceKey({ id: 'm', title: '矿坑', system: 'dnd', entries: [] }, {}, [])
  ).not.toEqual(sourceKey({ id: 'm', title: '矿坑', system: 'coc', entries: [] }, {}, []))
})
