import { useState } from 'react'
import type { Module, Settings } from './store'
import api from '../../api/client'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Outlet } from 'react-router-dom'
import { it, expect, vi } from 'vitest'
import Prep from './Prep'
import { sections } from './prepImport'

it('files a saved module only after a hold and release over a story', () => {
  const item: Module = { id: 'm', title: '迷雾', system: 'coc', entries: [], editedAt: 5 }
  const campaign = { id: 's', name: '海港', campaign: true, books: ['book'], order: ['b'] }
  const modules = [item, ...['a', 'b', 'book'].map((id) => ({ ...item, id, storyId: 's' }))]
  const settings = { stories: [campaign, { id: 'c', name: '短篇' }] }
  const saveSettings = vi.fn()
  const saveModule = vi.fn()
  const { container } = render(
    <MemoryRouter initialEntries={['/prep']}>
      <Routes>
        <Route element={<Outlet context={{ modules, settings, saveModule, saveSettings }} />}>
          <Route path="/prep" element={<Prep />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  const row = container.querySelector('[data-module-id]')!
  const story = screen.getByText('海港')
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientY: 150 }
  const hit = vi.fn().mockReturnValue(story)
  const original = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: hit })
  vi.useFakeTimers()
  try {
    fireEvent.pointerDown(row, pointer)
    fireEvent.pointerMove(row, { ...pointer, clientY: 100 })
    vi.advanceTimersByTime(550)
    fireEvent.pointerUp(row, pointer)
    expect(saveModule).not.toHaveBeenCalled()

    const hold = () => {
      fireEvent.pointerDown(row, pointer)
      vi.advanceTimersByTime(550)
      expect(row).toHaveClass('module-held')
    }
    hold()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.pointerUp(row, pointer)
    fireEvent.click(row, { detail: 1 })
    expect(row).toBeVisible()
    hold()
    hit.mockReturnValueOnce(null)
    fireEvent.pointerUp(row, pointer)
    expect(saveModule).not.toHaveBeenCalled()

    hold()
    hit.mockReturnValueOnce(screen.getByText('短篇'))
    fireEvent.pointerUp(row, { ...pointer, clientY: 90 })
    expect(saveModule).toHaveBeenCalledWith({ ...item, storyId: 'c' }, { preserveEditedAt: true })
    expect(saveSettings).not.toHaveBeenCalled()

    hold()
    fireEvent.pointerUp(row, { ...pointer, clientY: 45 })
    expect(saveModule).toHaveBeenLastCalledWith(
      { ...item, storyId: 's' },
      { preserveEditedAt: true }
    )
    expect(saveSettings.mock.calls[0][0].stories[0]).toEqual({
      ...campaign,
      order: ['b', 'a', 'm'],
    })
  } finally {
    vi.useRealTimers()
    if (original) Object.defineProperty(document, 'elementFromPoint', original)
    else Reflect.deleteProperty(document, 'elementFromPoint')
  }
})

it('preserves page references when splitting a long source', () => {
  const first = '【第1页】' + 'a'.repeat(24000)
  const parts = sections(first + '【第2页】下一页')
  expect(parts.every((p) => p.length <= 23000)).toBe(true)
  expect(parts[1]).toMatch(/^【第1页】/)
  expect(parts.join('').replaceAll('【第1页】', '')).toBe('a'.repeat(24000) + '【第2页】下一页')
})

it('creates a campaign from one source and keeps the book out of the prep queue', async () => {
  const original: Module = {
    id: 'book',
    storyId: 's',
    system: 'coc',
    entries: [],
    title: '原书',
    source: '第一章 港口\n调查码头\n第二章 灯塔\n查看日志',
  }
  const saved = vi.fn()
  function Library() {
    const [modules, setModules] = useState([original])
    const [settings, setSettings] = useState<Settings>({
      stories: [{ id: 's', name: '海港旧事', campaign: true }],
    })
    function saveSettings(next: Settings, chapters: Module[] = []) {
      saved(next, chapters)
      setModules([...modules, ...chapters])
      setSettings(next)
    }
    return <Outlet context={{ modules, settings, saveSettings, saveModule: vi.fn() }} />
  }
  render(
    <MemoryRouter initialEntries={['/prep?module=book']}>
      <Routes>
        <Route element={<Library />}>
          <Route path="/prep" element={<Prep />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
  fireEvent.click(screen.getByRole('button', { name: '模组原文' }))
  expect(screen.queryByRole('button', { name: '备团工具' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '长模组分章' }))
  expect(await screen.findByLabelText('第2章起始行')).toHaveValue(3)
  fireEvent.click(screen.getByRole('button', { name: '创建章节' }))
  fireEvent.click(await screen.findByRole('button', { name: '按章备团' }))
  const [settings, chapters] = saved.mock.calls[0] as [Settings, Module[]]
  expect(chapters.map((m) => m.source).join('')).toBe(original.source)
  expect(settings.stories?.[0]).toMatchObject({ books: ['book'], order: chapters.map((m) => m.id) })
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('已选 2 / 2 章')).toBeVisible()
  expect(dialog.queryByText('原书')).toBeNull()
})

it('keeps the story heading and resume target while moving chapters and changing status', async () => {
  const initial: Module[] = ['海港', '旧塔'].map((title, i) => ({
    title,
    id: String(i),
    system: 'coc',
    storyId: 'test',
    entries: [],
    editedAt: 20 - i,
  }))
  const write = vi.fn()
  function Library() {
    const [modules, setModules] = useState(initial)
    const [settings, saveSettings] = useState<Settings>({
      stories: [{ name: '回声', id: 'test', campaign: true, order: ['0', '1'] }],
    })
    function saveModule(m: Module, options?: unknown) {
      write(m, options)
      setModules([m, ...modules.filter((x) => x.id !== m.id)])
    }
    return <Outlet context={{ modules, settings, saveSettings, saveModule }} />
  }
  const { container } = render(
    <MemoryRouter initialEntries={['/prep?story=test']}>
      <Routes>
        <Route element={<Library />}>
          <Route path="/prep" element={<Prep />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  expect(screen.getByRole('heading', { name: '回声' })).toBeVisible()
  expect(screen.queryByText('最近备团')).toBeNull()
  expect(screen.getAllByRole('button', { name: '全局资料' })).toHaveLength(1)
  fireEvent.keyDown(container.querySelector('.gc-order-handle')!, { key: 'ArrowDown' })
  expect(container.querySelector('.chapter-open strong')).toHaveTextContent('旧塔')
  fireEvent.click(screen.getByRole('button', { name: /旧塔 章节状态/ }))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: '进行中' }))
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({ id: '1', chapterStatus: '进行中' }),
    { preserveEditedAt: true }
  )
  expect(container.querySelector('.story-recent')).toHaveTextContent('海港')
  fireEvent.click(screen.getByText('继续备团'))
  expect(await screen.findByLabelText('模组名')).toHaveValue('海港')
})

function createPersonFromDesk() {
  const views = within(screen.getByRole('group', { name: '备团主视图' }))
  fireEvent.click(views.getByRole('button', { name: '资料库' }))
  fireEvent.click(screen.getByRole('button', { name: '新建人物' }))
}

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
  createPersonFromDesk()
  fireEvent.change(screen.getByLabelText('规则系统'), { target: { value: 'dnd' } })
  fireEvent.change(screen.getByLabelText('条目名称'), { target: { value: '密室' } })
  expect(screen.queryByText('保存草稿')).toBeNull()
  expect(saveModule.mock.calls.at(-1)?.[0]).toMatchObject({
    title: '城堡',
    system: 'dnd',
    entries: [{ kind: '人物', name: '密室', secret: true }],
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
  createPersonFromDesk()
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
  fireEvent.change(screen.getByLabelText('原文来源'), {target:{value:modules[0].documents.at(-1)!.id}})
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
    .mockResolvedValue({ exposures: [], additions: [], changes: [] })
  try {
    const view = mount()
    expect(screen.getByText('AI 解析').closest('button')).toBeEnabled()
    expect(screen.queryByLabelText('AI 备团规则')).toBeNull()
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
      '/table/review',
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
    expect(screen.getByText('AI 解析').closest('button')).toBeEnabled()
    expect(screen.queryByLabelText('AI 备团规则')).toBeNull()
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
  expect(screen.getByRole('link', { name: 'AI 带团' })).toHaveAttribute('href', '/play?module=a')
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
])(
  'names pasted sources with supported titles only (%s / %s)',
  async (title, suggestedTitle, expected) => {
    const modules = [{ id: 'a', title, system: 'coc', entries: [], source: '雨夜\n窗外有雨。' }]
    const saveModule = vi.fn((value) => {
      modules[0] = value
    })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.spyOn(api, 'post')
      .mockResolvedValueOnce({
        suggestedTitle,
        entries: [{ kind: '地点', name: '书房', text: '窗外有雨' }],
      })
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
      fireEvent.click(screen.getByText('AI 解析'))
      await screen.findByText(/已解析 1 条/)
      expect(modules[0].title).toBe(expected)
    } finally {
      vi.restoreAllMocks()
    }
  }
)

it('resolves typed links before polishing without automatic supplemental calls', async () => {
  const modules = [
    {
      id: 'a',
      title: '城堡',
      system: 'coc',
      entries: [],
      source: '【第1页】甲走进书馆，书馆就是城堡图书馆。',
    },
  ]
  const saveModule = vi.fn((next) => {
    modules[0] = structuredClone(next)
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const call = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      entries: [
        {
          kind: '人物',
          name: '甲',
          text: '读者',
          links: [{ to: '地点：城堡图书馆', label: '前往' }],
        },
        {
          kind: '地点',
          name: '城堡图书馆',
          text: '借阅处',
          sources: [{ page: 1, quote: '城堡图书馆' }],
        },
      ],
    })
    .mockResolvedValueOnce({ exposures: [], additions: [] })
    .mockResolvedValueOnce({ changes: [] })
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
    fireEvent.click(screen.getByText('AI 解析'))
    await screen.findByText(/已解析 2 条/)
    expect(call.mock.calls.map((c) => c[0])).toEqual([
      '/table/parse',
      '/table/prep-proof',
      '/table/review',
    ])
    const rows = saveModule.mock.calls.at(-1)?.[0].entries
    expect(saveModule.mock.calls.at(-1)?.[0].prepOriginal[0].links[0].to).toBe('地点：城堡图书馆')
    expect(rows[0].links).toEqual([{ to: rows[1].id, label: '前往' }])
  } finally {
    vi.restoreAllMocks()
  }
})

it('does not silently replace a checkpoint from the retired interactive engine', () => {
  const modules = [{
    id: 'a', title: '城堡', system: 'coc', source: '【第1页】城堡', entries: [],
    prep: { source: 'previous', engine: { saved: [{ summary: '原断点' }] }, preview: [] },
  }]
  const saveModule = vi.fn()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const post = vi.spyOn(api, 'post')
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
    fireEvent.click(screen.getByText('AI 解析'))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('重新解析会替换该断点'))
    expect(post).not.toHaveBeenCalled()
    expect(saveModule).not.toHaveBeenCalled()
    expect(modules[0].prep.engine.saved).toEqual([{ summary: '原断点' }])
  } finally {
    vi.restoreAllMocks()
  }
})
