import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { characters } from '../../api'
import api from '../../api/client'
import AutoPrep from './AutoPrep'
import type { Module } from './store'

const m = {
  id: 'm',
  title: '雾港',
  system: 'coc' as const,
  entries: [],
  documents: [{ id: 'part', title: '秘密文件名', text: '秘密原文' }],
}
const task = {
  id: 'task',
  version: 'v',
  state: 'completed',
  used: 1,
  reused: 0,
  offset: 4,
  size: 4,
  created: 1,
  spec: { automatic: true, module: 'm', document: 'part', max_requests: 5 },
  card: {
    rules: 'CoC 7',
    warnings: ['恐怖'],
    blockers: [],
    minimum: 1,
    minutes: 90,
    materials: '文字',
  },
}
function mount(module: Module = m) {
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<Outlet context={{ sessions: [], savedRevision: async () => 7 }} />}>
          <Route path="/" element={<AutoPrep m={module} />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  fireEvent.click(screen.getByText('自主备团'))
}
afterEach(() => vi.restoreAllMocks())

it.each([true, false])('requests only authorized ready plans, original-only mode %s', async (originalOnly) => {
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url.endsWith('/provider')) return { service: 's', model: 'test', endpoint: 'local' }
    return url.endsWith('/overview') ? [] : task
  })
  const fields = { entries: [], media: [], related: [], ready: true, trigger: '取得车票' }
  mount({
    ...m,
    scenePlans: [
      { ...fields, kind: 'panel', id: 'ticket', name: '秘密车票' },
      { ...fields, kind: 'explore', id: 'inn', name: '秘密地图' },
    ],
  })
  const media = await screen.findByLabelText('复用已就绪互动与影音方案')
  const map = screen.getByLabelText('复用已就绪探索与战斗方案')
  expect(media).not.toBeChecked()
  expect(map).not.toBeChecked()
  expect(document.body.textContent).not.toContain('秘密')
  fireEvent.click(media)
  const mode = screen.getByLabelText(/已有方案/)
  fireEvent.change(mode, { target: { value: 'original' } })
  expect(screen.queryByRole('checkbox')).toBeNull()
  fireEvent.change(mode, { target: { value: 'check' } })
  expect(screen.getByLabelText('复用已就绪互动与影音方案')).not.toBeChecked()
  fireEvent.click(screen.getByLabelText('复用已就绪互动与影音方案'))
  if (originalOnly) fireEvent.change(mode, { target: { value: 'original' } })
  fireEvent.click(screen.getByText('授权并开始'))
  await waitFor(() => expect(post).toHaveBeenCalledWith(
    '/table/prep-tasks',
    expect.objectContaining({ original_only: originalOnly, allow_media: !originalOnly, allow_map: false })
  ))
})

it('omits unready plans and plans without a trigger from consent', async () => {
  vi.spyOn(api, 'post').mockImplementation(async (url) =>
    url.endsWith('/provider') ? { service: 's', model: 'test', endpoint: 'local' } : []
  )
  const fields = { entries: [], media: [], related: [] }
  mount({
    ...m,
    scenePlans: [
      { ...fields, kind: 'panel', id: 'a', name: '文档', ready: false, trigger: '收到' },
      { ...fields, kind: 'battle', id: 'b', name: '地图', ready: true, trigger: '  ' },
    ],
  })
  await screen.findByText('授权并开始')
  expect(screen.queryByRole('checkbox')).toBeNull()
})

it('asks for a bounded grant, then keeps the opening private and requires a party check', async () => {
  const card = { id: 'c', name: '调查员', schema_ref: 'coc', data: { hp_current: 8 } }
  vi.spyOn(characters, 'list').mockResolvedValue({ characters: [card] } as Awaited<
    ReturnType<typeof characters.list>
  >)
  vi.spyOn(characters, 'get').mockResolvedValue(card as Awaited<ReturnType<typeof characters.get>>)
  let active = false
  const post = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
    if (url.endsWith('/provider')) return { service: 's', model: 'test', endpoint: 'local' }
    if (url.endsWith('/overview')) return active ? [task] : []
    if (url.endsWith('/launch'))
      return { confirmation: 'stamp', checks: 2, risks: ['战斗风险较高'], blockers: [] }
    active = true
    return task
  })
  mount()
  const button = await screen.findByText('授权并开始')
  await waitFor(() => expect(button).toBeEnabled())
  expect(post).toHaveBeenCalledTimes(2)
  fireEvent.change(screen.getByLabelText('请求上限'), { target: { value: '5' } })
  fireEvent.click(button)
  await screen.findByText('约 90 分钟')
  expect(post).toHaveBeenCalledWith(
    '/table/prep-tasks',
    expect.objectContaining({
      automatic: true,
      module: 'm',
      revision: 7,
      max_requests: 5,
      document: 'part',
    })
  )
  expect(document.body.textContent).not.toContain('秘密')
  fireEvent.change(await screen.findByLabelText('绑定角色卡'), { target: { value: 'c' } })
  fireEvent.click(screen.getByText('核对队伍并试跑'))
  const start = await screen.findByText('开始冒险')
  expect(start).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  expect(start).toBeEnabled()
})

it('does not regenerate a key or send more requests when reopening a paused task', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation(async (url: string) =>
      url.endsWith('/provider') ? {} : [{ ...task, state: 'paused', card: undefined }]
    )
  mount()
  await screen.findByText('已暂停')
  fireEvent.click(screen.getByText('取消任务'))
  await screen.findByText('确认取消')
  expect(post).toHaveBeenCalledTimes(2)
})
