import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { NpcFields } from './NpcFields'
import { splitCoc } from './NpcValues'
import { playEntries, standard } from './npc'
import { collectTemplates, finalize } from './finalize'
import { combine } from './combine'
import { characters } from '../../api'
import api from '../../api/client'
import type { Entry, Module, Settings } from './store'
import type { Card } from './sheet'

const npc: Entry = {
  id: 'a',
  kind: '人物',
  name: '甲',
  text: '【案发经过】\n逃走',
  secret: true,
  numbers: 'HP：421\nMOV：0\nDEX：N/A\n【理智损失】\n1D8/5D10',
}
const m: Module = { id: 'm', title: '模组', system: 'coc', entries: [npc] }
const card = { id: 'new', name: '甲', schema_ref: 'coc7', data: { hp_current: 8 } } as Card
afterEach(() => vi.restoreAllMocks())

it('untemplated attributes preserve literal zero, N/A and dice', () => {
  const { data, other } = splitCoc(npc.numbers!)
  expect([...data.values()]).toEqual(['421', '0', 'N/A'])
  expect(other).toContain('1D8/5D10')
})
it('shares an appendix block while retaining the named NPC and provenance', () => {
  const rows = [
    { ...npc, templateName: 'Horncaller', numbers: '' },
    {
      ...npc,
      id: 'b',
      kind: '怪物',
      name: '唤角师 Horncaller',
      page: 15,
      templateOnly: true,
      text: '唤角师 Horncaller',
    },
  ]
  const result = collectTemplates(m, rows, [])
  expect(result.rows).toHaveLength(1)
  expect(result.rows[0]).toMatchObject({ kind: '人物', pages: [15] })
  expect(standard({ ...m, templates: result.templates }, rows[0])).toBe(npc.numbers)
})
it('uses only the selected card, never falls back or overwrites the standard numbers', async () => {
  const get = vi.fn().mockResolvedValue(card)
  const entry = { ...npc, characterId: card.id, useCard: true }
  const linked = { ...m, entries: [entry] }
  const [played] = await playEntries(linked, get)
  expect(played.numbers).toBe('HP：8')
  expect(played.text).toBe(npc.text)
  expect(entry.numbers).toBe(npc.numbers)
  get.mockRejectedValue(Error())
  await expect(playEntries(linked, get)).rejects.toThrow('重新关联')
  expect((await playEntries(m, get))[0].numbers).toBe(npc.numbers)
  expect(get).toHaveBeenCalledTimes(2)
})
it('keeps original data when final review changes dice and strips page headings', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ changes: [{ id: 'a', numbers: 'HP：421' }] })
  const warnings: string[] = []
  const [out] = await finalize(
    m,
    {} as Settings,
    [{ ...npc, text: '【第2页】正文', pages: [2], characterId: 'private-id', useCard: true }],
    vi.fn(),
    new AbortController().signal,
    warnings
  )
  expect(out.numbers).toEqual(npc.numbers)
  expect(out.text).toEqual('正文')
  expect(out.pages).toEqual([2])
  expect(warnings.length).toBe(1)
  expect(JSON.stringify(post.mock.calls)).not.toContain('private-id')
})
it('remaps references and assets on explicit merge', () => {
  const rows = [
    npc,
    { ...npc, id: 'b', name: '别名' },
    { ...npc, id: 'c', links: [{ to: 'b', label: '同事' }] },
  ]
  const next = combine(
    { ...m, assets: [{ entryId: 'b' }] as Module['assets'] },
    rows,
    new Map([['b', 'a']])
  )
  expect(next.assets?.[0].entryId).toBe('a')
  expect(next.entries[1].links?.[0].to).toBe('a')
})
it('creates only after confirmation, associates, and switches back without losing values', async () => {
  const list = vi
    .spyOn(characters, 'list')
    .mockResolvedValue({ characters: [] } as Awaited<ReturnType<typeof characters.list>>)
  vi.spyOn(characters, 'get').mockResolvedValue(card)
  vi.spyOn(characters, 'listSchemas').mockResolvedValue({
    schemas: [{ schema_id: 'coc7', name: 'COC' }],
  } as Awaited<ReturnType<typeof characters.listSchemas>>)
  const create = vi.spyOn(characters, 'create').mockResolvedValue(card)
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ name: '甲', data: {}, labels: {}, entries: {} })
  function Form() {
    const [e, set] = useState(npc)
    return <NpcFields m={m} e={e} update={(p) => set({ ...e, ...p })} />
  }
  render(
    <MemoryRouter>
      <Form />
    </MemoryRouter>
  )
  expect(list).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('数值来源'), { target: { value: 'card' } })
  fireEvent.click(screen.getByRole('button', { name: 'AI 创建并关联角色卡' }))
  const generate = await screen.findByText('生成建议')
  await waitFor(() => expect(generate).toBeEnabled())
  fireEvent.click(generate)
  const accept = await screen.findByText('创建并关联')
  expect(create).not.toHaveBeenCalled()
  expect(JSON.stringify(post.mock.calls)).toContain('421')
  fireEvent.click(accept)
  await waitFor(() => expect(screen.getByLabelText('关联角色卡')).toHaveValue('new'))
  expect(screen.queryByLabelText('HP')).toBeNull()
  fireEvent.change(screen.getByLabelText('数值来源'), { target: { value: 'standard' } })
  expect(screen.getByLabelText('HP')).toHaveValue('421')
})

it('retains signed, repeated and labelled values and leaves random tables intact', async () => {
  const rows: Entry[] = ['HP：10\nMP：5', 'HP：10\nMP：10', '伤害：1d6-2'].map((numbers, i) => ({
    ...npc,
    id: String(i),
    numbers,
  }))
  rows.push({ ...npc, id: 'r', kind: '随机表', text: '|1|雨|' })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    changes: [
      { id: '0', numbers: 'MP：10\nHP：5' },
      { id: '1', numbers: 'HP：10' },
      { id: '2', numbers: '伤害：1d6+2' },
      { id: 'r', text: '改动' },
    ],
  })
  const warnings: string[] = []
  expect(
    await finalize(m, {} as Settings, rows, vi.fn(), new AbortController().signal, warnings)
  ).toEqual(rows)
  expect(warnings).toHaveLength(3)
  expect(JSON.stringify(post.mock.calls)).not.toContain('随机表')
})
it('shares only relevant same-book template names across batches', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ changes: [] })
  const hero = { ...npc, bookId: 'a', identity: '半人马唤角师', secret: false }
  const other = { ...npc, bookId: 'b', name: '半人马', kind: '怪物', id: 'b', secret: false }
  const block = { ...other, bookId: 'a', id: 'c', name: '唤角师' }
  await finalize(m, {} as Settings, [hero, other, block], vi.fn(), new AbortController().signal, [])
  expect(post.mock.calls[0][1]).toMatchObject({
    text: JSON.stringify({ 同书其他批次数值模板候选: ['唤角师'] }),
  })
})
