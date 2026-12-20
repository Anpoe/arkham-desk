import { useState } from 'react'
import type { Module } from './store'
import api from '../../api/client'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Outlet } from 'react-router-dom'
import { it, expect, vi } from 'vitest'
import Prep from './Prep'
import { sections } from './prepImport'

it('preserves page references when splitting a long source', () => {
  const first = '【第1页】' + 'a'.repeat(24000)
  const parts = sections(first + '【第2页】下一页')
  expect(parts.every((p) => p.length <= 23000)).toBe(true)
  expect(parts[1]).toMatch(/^【第1页】/)
  expect(parts.join('').replaceAll('【第1页】', '')).toBe('a'.repeat(24000) + '【第2页】下一页')
})

it('names an empty module before adding a private manual entry', async () => {
  const saveModule = vi.fn()
  function Library() {
    const [modules, setModules] = useState<Module[]>([])
    function save(m: Module) {
      saveModule(m)
      setModules([m])
    }
    return <Outlet context={{ modules, saveModule: save }} />
  }
  render(
    <MemoryRouter initialEntries={['/prep']}>
      <Routes>
        <Route element={<Library />}>
          <Route path="/prep" element={<Prep />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  fireEvent.click(screen.getByText('新建模组'))
  const input = screen.getByLabelText('模组名称')
  expect(input).toHaveFocus()
  fireEvent.change(input, { target: { value: '  ' } })
  expect(screen.getByRole('button', { name: '创建' })).toBeDisabled()
  fireEvent.change(input, { target: { value: ' 城堡 ' } })
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  expect(await screen.findByLabelText('模组名')).toHaveValue('城堡')
  expect(saveModule).toHaveBeenCalledWith(expect.objectContaining({ title: '城堡', entries: [] }))
  fireEvent.click(screen.getByRole('button', { name: '新建人物' }))
  fireEvent.change(screen.getByLabelText('规则系统'), { target: { value: 'dnd' } })
  fireEvent.change(screen.getByLabelText('条目名称'), { target: { value: '密室' } })
  expect(screen.queryByText('保存草稿')).toBeNull()
  expect(saveModule.mock.calls.at(-1)?.[0]).toMatchObject({
    title: '城堡',
    system: 'dnd',
    entries: [{ name: '密室', secret: true }],
  })
})

it('identifies the active entry and returns to the choices without losing unsaved text', () => {
  render(
    <MemoryRouter initialEntries={['/prep']}>
      <Routes>
        <Route element={<Outlet context={{ modules: [], saveModule: vi.fn() }} />}>
          <Route path="/prep" element={<Prep />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  fireEvent.click(screen.getByText('粘贴原文'))
  expect(screen.getByRole('dialog', { name: '选择备团规则' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'D&D 5e' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'CoC 7 版' }))
  expect(screen.queryByLabelText('AI 备团规则')).toBeNull()
  expect(screen.getByText('粘贴原文')).toHaveAttribute('aria-current', 'page')
  fireEvent.change(screen.getByLabelText('模组原文'), { target: { value: '雨夜' } })
  fireEvent.click(screen.getByRole('button', { name: '返回备团' }))
  expect(screen.getByText('开始备团')).toBeInTheDocument()
  fireEvent.click(screen.getByText('继续编辑'))
  expect(screen.getByLabelText('模组原文')).toHaveValue('雨夜')
  fireEvent.keyDown(screen.getByLabelText('模组原文'), { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: '新建人物' }))
  expect(screen.getByRole('navigation', { name: '备团导航' })).toHaveTextContent('添加条目')
  fireEvent.click(screen.getByRole('button', { name: '返回备团' }))
  fireEvent.click(screen.getByText('继续编辑'))
  expect(screen.getByLabelText('条目名称')).toHaveValue('新条目')
})

it('keeps edited local sources and skips occupied filenames on repeat import', async () => {
  const saveModule = vi.fn()
  const modules = [
    {
      id: 'a',
      title: '城堡',
      system: 'coc',
      entries: [],
      localName: '城堡 (2).txt',
      source: '已编辑',
      documents: [{ local: true, id: 'old', title: '城堡.txt', text: '初稿' }],
    },
  ]
  saveModule.mockImplementation((next) => {
    modules[0] = next
  })
  const { container } = render(
    <MemoryRouter initialEntries={['/prep?module=a&step=file']}>
      <Routes>
        <Route element={<Outlet context={{ modules, saveModule }} />}>
          <Route path="/prep" element={<Prep />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  const upload = vi.spyOn(api, 'upload').mockResolvedValue({ path: 'books/test.txt' })
  const scan = vi.spyOn(api, 'post').mockResolvedValue({})
  fireEvent.change(container.querySelector('input[type=file]')!, {
    target: { files: [{ name: '城堡.txt', text: async () => '新版' }] },
  })
  await screen.findByText('城堡 (3).txt')
  expect(upload).toHaveBeenCalledWith(
    '/files/upload',
    expect.objectContaining({ name: '城堡.txt' }),
    {
      destination: 'books',
      relative_dir: 'Call of Cthulhu 7e/冒险模组 Adventures',
      on_conflict: 'rename',
    }
  )
  expect(scan).toHaveBeenCalledWith(
    '/rescan',
    expect.objectContaining({ scope: 'books/Call of Cthulhu 7e/冒险模组 Adventures' })
  )
  vi.restoreAllMocks()
  expect(saveModule.mock.calls.at(-1)?.[0]).toMatchObject({
    source: '新版',
    localName: '城堡 (3).txt',
    documents: [{ text: '初稿' }, { local: true, title: '城堡 (2).txt', text: '已编辑' }],
  })
  fireEvent.click(screen.getByText('城堡 (2).txt'))
  expect(screen.getByLabelText('模组原文')).toHaveValue('已编辑')
})

it('resumes the saved segment after a remount without duplicating or overwriting notes', async () => {
  const modules = [
    {
      id: 'a',
      title: '城堡',
      system: 'dnd',
      entries: [],
      source: '【第1页】' + '甲'.repeat(5100),
      documents: [{ id: 'other', title: '手册', text: '【第2页】' + '乙'.repeat(2000) }],
    },
  ]
  const saveModule = vi.fn((next) => {
    modules[0] = structuredClone(next)
  })
  const mount = () =>
    render(
      <MemoryRouter initialEntries={['/prep?module=a&step=file']}>
        <Routes>
          <Route element={<Outlet context={{ modules, saveModule, settings: {} }} />}>
            <Route path="/prep" element={<Prep />} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const apiCall = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ entities: [] })
    .mockResolvedValueOnce({ entries: [{ kind: '人物', name: '甲', text: '原始' }] })
    .mockRejectedValueOnce(Error('模型服务限流'))
    .mockResolvedValueOnce({ entries: [{ kind: '地点', name: '乙', text: '第二段' }] })
    .mockResolvedValue({ exposures: [], additions: [] })
  try {
    const view = mount()
    expect(screen.getByText('AI 解析').closest('button')).toBeDisabled()
    expect(within(screen.getByLabelText('AI 备团规则')).getByRole('option', { name: 'D&D 5e' })).toBeEnabled()
    fireEvent.change(screen.getByLabelText('AI 备团规则'), { target: { value: 'coc' } })
    fireEvent.click(screen.getByText('AI 解析'))
    await screen.findByText(/模型服务限流/)
    view.unmount()
    expect(modules[0]).toMatchObject({
      entries: [{ name: '甲' }],
      prep: { indexed: 1, checked: 0 },
    })
    Object.assign(modules[0].entries[0], { text: '手改' })
    mount()
    fireEvent.click(screen.getByText('继续解析'))
    await screen.findByText(/已解析 2 条/)
    expect(apiCall.mock.calls.map((c) => c[0])).toEqual([
      '/table/prep-index',
      '/table/parse',
      '/table/parse',
      '/table/parse',
      '/table/prep-proof',
      '/table/prep-proof',
    ])
    expect(modules[0].entries).toMatchObject([{ text: '手改' }, { name: '乙' }])
    expect(modules[0]).not.toHaveProperty('prep', expect.anything())
  } finally {
    vi.restoreAllMocks()
  }
})

it('limits automatic retries and persists the smaller pending segment', async () => {
  const modules = [
    { id: 'a', title: '城堡', system: 'coc', entries: [], source: '【第1页】' + '甲'.repeat(5400) },
  ]
  const saveModule = vi.fn((next) => {
    modules[0] = structuredClone(next)
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const apiCall = vi.spyOn(api, 'post').mockRejectedValue(Error('备团连接中断，未收到正文'))
  try {
    render(
      <MemoryRouter initialEntries={['/prep?module=a&step=file']}>
        <Routes>
          <Route element={<Outlet context={{ modules, saveModule, settings: {} }} />}>
            <Route path="/prep" element={<Prep />} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
    expect(screen.getByText('AI 解析').closest('button')).toBeDisabled()
    expect(within(screen.getByLabelText('AI 备团规则')).getByRole('option', { name: 'D&D 5e' })).toBeEnabled()
    fireEvent.change(screen.getByLabelText('AI 备团规则'), { target: { value: 'coc' } })
    fireEvent.click(screen.getByText('AI 解析'))
    await screen.findByText(/可从断点继续/, {}, { timeout: 4000 })
    expect(apiCall).toHaveBeenCalledTimes(2)
    const job = saveModule.mock.calls.at(-1)?.[0].prep
    expect(job.parts).toHaveLength(3)
    expect(job.parts[0].text.length).toBeLessThan(1500)
    expect(job.rows).toHaveLength(0)
  } finally {
    vi.restoreAllMocks()
  }
})

it('returns directly to a blank prep home and reopens the saved module', () => {
  const modules = [{ id: 'a', title: '城堡', system: 'coc', entries: [] }]
  render(
    <MemoryRouter initialEntries={['/prep?module=a']}>
      <Routes>
        <Route element={<Outlet context={{ modules, saveModule: vi.fn(), settings: {} }} />}>
          <Route path="/prep" element={<Prep />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: '返回备团' }))
  expect(screen.getByText('最近备团')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '开始跑团' })).toHaveAttribute('href', '/play?module=a')
  expect(screen.queryByLabelText('模组名')).toBeNull()
  expect(screen.queryByLabelText('选择模组')).toBeNull()
  expect(screen.getByLabelText('AI 跑团设置')).toBeInTheDocument()
  expect(screen.queryByText('继续编辑')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '继续备团' }))
  expect(screen.getByRole('button', { name: '返回备团' })).toBeInTheDocument()
})

it.each([
  ['', '雨夜', '雨夜'],
  ['手写标题', '雨夜', '手写标题'],
  ['', '虚构标题', ''],
])('names pasted sources with supported titles only (%s / %s)', async (title, suggestedTitle, expected) => {
  const modules = [{ id: 'a', title, system: 'coc', entries: [], source: '雨夜\n窗外有雨。' }]
  const saveModule = vi.fn((value) => { modules[0] = value })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.spyOn(api, 'post')
    .mockResolvedValueOnce({ suggestedTitle, entries: [{ kind: '地点', name: '书房', text: '窗外有雨' }] })
    .mockResolvedValue({ exposures: [], additions: [] })
  try {
    render(
      <MemoryRouter initialEntries={['/prep?module=a&step=paste']}>
        <Routes>
          <Route element={<Outlet context={{ modules, saveModule, settings: {} }} />}>
            <Route path="/prep" element={<Prep />} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
    fireEvent.change(screen.getByLabelText('AI 备团规则'), { target: { value: 'coc' } })
    fireEvent.click(screen.getByText('AI 解析'))
    await screen.findByText(/已解析 1 条/)
    expect(modules[0].title).toBe(expected)
  } finally {
    vi.restoreAllMocks()
  }
})
