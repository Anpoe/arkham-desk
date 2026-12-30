import { StrictMode, useState } from 'react'
import { MemoryRouter, Outlet, Routes, Route } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { characters } from '../../api'
import api from '../../api/client'
import DeskLaunch, { type DeskGrant } from './DeskLaunch'
import Game from './PlayGame'
import type { Session, Module } from './store'

it('saves a new party once before starting the paired opening under StrictMode', async () => {
  const cards = ['老师', '学生'].map((name, i) => ({ id: String(i), name, schema_ref: 'dnd-test' }))
  const m: Module = { id: 'm', title: '故事', system: 'dnd', entries: [
    { id: 'e', kind: '场景', name: '书房', text: '下午' },
  ] }
  const get = vi.spyOn(characters, 'get').mockImplementation(async (id) =>
    ({ ...cards[Number(id)], data: { hp_current: 12 }, computed: {}, entries: {} }) as never)
  const actions: string[] = []
  const post = vi.spyOn(api, 'post').mockImplementation(async (url, value) => {
    const data = value as Record<string, string>
    if (url === '/table/host/desk') {
      if (data.ticket) { actions.push('claim'); return { pair: 'p' } }
      return { module: 'm', branch: 'b', title: '冒险', cards, opening: '从书房开始' }
    }
    if (data.action === 'start') {
      expect(data.mcp_pair).toBe('p')
      actions.push('start')
      return { grant: 'granted' }
    }
    if (data.action === 'turn') {
      actions.push('turn')
      return { event: data.event, text: '午后。', clues: [] }
    }
    return {}
  })
  const savedRevision = async () => 2
  const save = (s: Session) => actions.push(s.turns.at(-1)?.text || s.state.actors.map(a => a.name).join('/'))
  function Test() {
    const [launch, set] = useState<{ s: Session; desk: DeskGrant }>()
    return launch ? <Game {...launch} m={m} save={save} start={vi.fn()} savedRevision={savedRevision} />
      : <DeskLaunch ticket="t" enter={(s, desk) => set({ s, desk })} />
  }
  try {
    render(<StrictMode><MemoryRouter><Routes>
      <Route element={<Outlet context={{ modules: [m], sessions: [], saveSession: save, savedRevision }} />}>
        <Route path="/" element={<Test />} />
      </Route>
    </Routes></MemoryRouter></StrictMode>)
    await waitFor(() => expect(actions).toEqual(['claim', '老师/学生', 'start', '从书房开始', 'turn', '午后。']))
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally {
    post.mockRestore()
    get.mockRestore()
  }
})

it('refreshes a prepared branch created during the desk wait and grants its opening once', async () => {
  const plan = { prepared: true, resume: true, module: 'm', branch: 's', title: '钟楼',
    revision: 5, count: 0, cards: [{ id: 'pc' }] }
  const post = vi.spyOn(api, 'post').mockImplementation(async (_, value) =>
    (value as { ticket?: string }).ticket ? { pair: 'grant' } : plan)
  const module = { id: 'm', prepared: true, title: '钟楼', system: 'coc', entries: [] }
  const session = { id: 's', moduleId: 'm', prepared: true, mode: 'solo', turns: [],
    state: { actors: [{ link: { id: 'pc' } }] } }
  const enter = vi.fn()
  const saveSession = vi.fn()
  let revision = 4
  function Library() {
    const [loaded, setLoaded] = useState(false)
    return <Outlet context={{
      modules: loaded ? [module] : [], sessions: loaded ? [session] : [], saveSession,
      savedRevision: async () => revision,
      refreshSaved: async (expected: number) => {
        expect(expected).toBe(5)
        revision = expected
        setLoaded(true)
      },
    }} />
  }
  try {
    render(<StrictMode><MemoryRouter><Routes>
      <Route element={<Library />}>
        <Route path="/" element={<DeskLaunch ticket="t" enter={enter} />} />
      </Route>
    </Routes></MemoryRouter></StrictMode>)
    await waitFor(() => expect(enter).toHaveBeenCalledTimes(1))
    expect(enter).toHaveBeenCalledWith(session, expect.objectContaining({ branch: 's', pair: 'grant' }))
    expect(saveSession).not.toHaveBeenCalled()
  } finally {
    post.mockRestore()
  }
})

it('shows the last actual MCP lookup and a keyboard-accessible exit', async () => {
  let calls = 0
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    if (++calls === 1) return { pair: 'p' }
    if (calls === 2) return { status: 'waiting', phase: 'searched', detail: '给我你的思维瓶' }
    return new Promise(() => {})
  })
  try {
    render(<MemoryRouter><Routes>
      <Route element={<Outlet context={{ savedRevision: async () => 2 }} />}>
        <Route path="/" element={<DeskLaunch ticket="t" enter={vi.fn()} />} />
      </Route>
    </Routes></MemoryRouter>)
    expect(await screen.findByText('查询完成，等待下一条指令')).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent('给我你的思维瓶')
    expect(screen.getByRole('link', { name: '返回大厅' })).toHaveAttribute('href', '/play')
  } finally {
    post.mockRestore()
  }
})

it('checks the live grant and restores sending without submitting the draft', async () => {
  const s: Session = {
    id: 'resumed', moduleId: 'm', title: '深水城', mode: 'solo', codexHost: true,
    turns: [{ role: 'assistant', speaker: '主持', text: '你好' }],
    state: { actors: [{ id: 'pc', name: '老师', items: [], stats: {} }],
      scene: '书房', time: '', goals: [], known: [] },
  }
  const m: Module = { id: 'm', title: '深水城', system: 'dnd',
    entries: [{ id: 'e', kind: '场景', name: '书房', text: '下午' }] }
  const started: string[] = []
  const post = vi.spyOn(api, 'post').mockImplementation(async (url, value) => {
    const data = value as Record<string, string>
    if (url === '/table/host/connections') return { active: [] }
    if (url === '/table/host/desk' && data.resume === s.id) return { pair: 'new' }
    if (data.action === 'start') {
      started.push(data.mcp_pair)
      return { grant: 'grant', auto_host: true }
    }
    return {}
  })
  try {
    render(<MemoryRouter><Game s={s} m={m} save={vi.fn()} start={vi.fn()} savedRevision={async () => 2}
      desk={{ branch: s.id, pair: 'old', draft: '草稿', automatic: true }} /></MemoryRouter>)
    expect(await screen.findByText('MCP 已连接')).toBeVisible()
    fireEvent.change(screen.getByDisplayValue('草稿'), { target: { value: '保留修改' } })
    fireEvent.focus(window)
    const reconnect = await screen.findByRole('button', { name: '重新连接' })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    fireEvent.click(reconnect)
    expect(await screen.findByText('MCP 已连接')).toBeVisible()
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
    expect(screen.getByDisplayValue('保留修改')).toBeVisible()
    expect(started).toEqual(['old', 'new'])
    expect(post.mock.calls.some(([, data]) => (data as { action?: string }).action === 'turn')).toBe(false)
  } finally {
    post.mockRestore()
  }
})

it('replays an interrupted event from the journal without adding a second user turn', async () => {
  const s: Session = {
    id: 'pending', moduleId: 'm', title: '深水城', mode: 'solo', codexHost: true, hostPending: 'original',
    turns: [{ role: 'user', speaker: '老师', text: '检查', hostKind: 'action', hostEvent: 'original' }],
    state: { actors: [{ id: 'pc', name: '老师', items: [], stats: {} }],
      scene: '书房', time: '', goals: [], known: [] },
  }
  const m: Module = { id: 'm', title: '深水城', system: 'dnd',
    entries: [{ id: 'e', kind: '场景', name: '书房', text: '下午' }] }
  const actions: string[] = []
  const post = vi.spyOn(api, 'post').mockImplementation(async (_, value) => {
    const data = value as Record<string, string>
    actions.push(data.action)
    if (data.action === 'inspect') return { status: 'ready' }
    if (data.action === 'start') return { grant: 'grant', auto_host: true }
    if (data.action === 'replay') return { event: data.event, text: '已恢复', clues: [] }
    return {}
  })
  const save = vi.fn()
  try {
    render(<MemoryRouter><Game s={s} m={m} save={save} start={vi.fn()} savedRevision={async () => 2}
      desk={{ branch: s.id, pair: 'p', pending: 'original', automatic: true }} /></MemoryRouter>)
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(actions).toEqual(['inspect', 'start', 'replay'])
    expect(save.mock.calls[0][0].turns.map((t: { text: string }) => t.text)).toEqual(['检查', '已恢复'])
  } finally {
    post.mockRestore()
  }
})

it('joins the same saved branch from two ordinary windows without starting or stopping its host', async () => {
  const s: Session = {
    id: 'shared', moduleId: 'm', title: '深水城', mode: 'solo', codexHost: true,
    turns: [{ role: 'assistant', speaker: '主持', text: '你好' }],
    state: { actors: [{ id: 'pc', name: '老师', items: [], stats: {} }],
      scene: '书房', time: '', goals: [], known: [] },
  }
  const m: Module = { id: 'm', title: '深水城', system: 'dnd',
    entries: [{ id: 'e', kind: '场景', name: '书房', text: '下午' }] }
  const refresh = vi.fn()
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) =>
    url === '/table/host/binding' ? { status: 'connected', provider: 'auto', token: 't', grant: 'g' }
      : { active: [{ grant: 'g' }] })
  const open = () => render(<MemoryRouter><Game s={s} m={m} save={vi.fn()} start={vi.fn()}
    savedRevision={async () => 4} refreshSaved={refresh} /></MemoryRouter>)
  try {
    const a = open()
    const b = open()
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'MCP 已连接' })).toHaveLength(2))
    a.unmount()
    expect(screen.getByRole('button', { name: 'MCP 已连接' })).toBeVisible()
    b.unmount()
    expect(post.mock.calls.every(([url]) => url === '/table/host/binding')).toBe(true)
    expect(post).toHaveBeenCalledWith('/table/host/binding',
      { branch: 'shared', revision: 4, restore: true, resume: false })
  } finally {
    post.mockRestore()
  }
})

it('plays from a LAN phone without a desktop token, pairing or host controls', async () => {
  const s: Session = {
    id: 'phone', moduleId: 'm', title: '深水城', mode: 'solo', codexHost: true,
    turns: [{ role: 'assistant', speaker: '主持', text: '你好' }],
    state: { actors: [{ id: 'pc', name: '老师', items: [], stats: {} }],
      scene: '书房', time: '', goals: [], known: [] },
  }
  const m: Module = { id: 'm', title: '深水城', system: 'dnd',
    entries: [{ id: 'e', kind: '场景', name: '书房', text: '下午' }] }
  const save = vi.fn()
  let finish!: () => void
  const pause = new Promise<void>(resolve => { finish = resolve })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url, value, options) => {
    if (url === '/table/host/mobile/binding') return { status: 'connected', provider: 'auto', play_id: 'phone-only' }
    if (url === '/table/host/mobile/turn') {
      options?.onPreview?.('收')
      await pause
      return { event: (value as { event: string }).event, text: '收到', clues: [] }
    }
    throw Error('Unexpected desktop request')
  })
  const originalCrypto = globalThis.crypto
  vi.stubGlobal('crypto', { getRandomValues: originalCrypto.getRandomValues.bind(originalCrypto) })
  try {
    function Phone() {
      const [session, update] = useState(s)
      return <Game remote s={session} m={m} save={value => { save(value); update(value) }} start={vi.fn()}
        savedRevision={async () => 4} refreshSaved={vi.fn()} />
    }
    const view = render(<MemoryRouter><Phone /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: 'MCP 已连接' })).toBeVisible()
    expect(screen.queryByText('切换主持')).toBeNull()
    expect(screen.queryByText('暂停主持')).toBeNull()
    fireEvent.change(screen.getByPlaceholderText('输入内容…'), { target: { value: '我检查书桌' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText('收')).toBeVisible()
    expect(save).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('收')).toBeNull()
    expect(screen.getAllByText('收到')).toHaveLength(1)
    const event = save.mock.calls[0][0].hostPending
    expect(event).toMatch(/^[0-9a-f-]{36}$/)
    expect(post).toHaveBeenCalledWith('/table/host/mobile/turn',
      { action: 'turn', branch: 'phone', event, revision: 4, play_id: 'phone-only' }, expect.anything())
    expect(save.mock.calls[1][0].turns.at(-1).text).toBe('收到')
    expect(screen.getByPlaceholderText('输入内容…')).toHaveValue('')
    view.unmount()
    expect(post.mock.calls.every(([url]) => url.startsWith('/table/host/mobile/'))).toBe(true)
  } finally {
    vi.unstubAllGlobals()
    post.mockRestore()
  }
})

it('shows an old exchange once under the companion and leaves the actual save intact', () => {
  const s: Session = {
    id: 'old', moduleId: 'm', title: '深水城', mode: 'solo', codexHost: true,
    turns: [
      { role: 'assistant', text: '瓶子很轻。\n\n坦塔林恩凑到你身边，好奇地端详着它。\n\n维斯卡：「成交！」\n\n坦塔林恩：「老师，咱们先问问吧？」' },
      { role: 'assistant', speaker: '坦塔林恩·乌尔布林特', speakerId: 'student', text: '老师，咱们先问问吧？ 提议：问问他们。' },
    ],
    state: { actors: [{ id: 'pc', name: '老师', items: [], stats: {} },
      { id: 'student', name: '坦塔林恩·乌尔布林特', items: [], stats: {} }],
      scene: '旧水道', time: '', goals: [], known: [] },
  }
  const m: Module = { id: 'm', title: '深水城', system: 'dnd', entries: [] }
  const before = JSON.stringify(s)
  const { container } = render(<MemoryRouter><Game s={s} m={m} save={vi.fn()} start={vi.fn()} /></MemoryRouter>)
  const dm = container.querySelector('article.assistant:not(.companion)')!
  expect(dm).toHaveTextContent('维斯卡：「成交！」')
  expect(dm).not.toHaveTextContent('坦塔林恩')
  const teammate = container.querySelector('article.companion')!
  expect(teammate).toHaveTextContent('凑到你身边')
  expect(teammate).toHaveTextContent('行动提议')
  expect(container.textContent!.split('咱们先问问吧？')).toHaveLength(2)
  expect(JSON.stringify(s)).toBe(before)
})

it.each([undefined, 1])('places a public introduction before the NPC response (position %s)', afterParagraphs => {
  const s: Session = {
    id: 'volo', moduleId: 'm', title: '深水城', mode: 'solo', codexHost: true,
    turns: [
      { role: 'assistant', text: '瓦罗闻声抬头。\n\n瓦罗：「只有一半？我的小朋友。」\n\n瓦罗：「请坐。」' },
      { role: 'assistant', speaker: '坦塔林恩', speakerId: 'student', text: '至少有一半得怪他！',
        afterParagraphs, companion: { gesture: '挥了挥手。', speech: '至少有一半得怪他！', intent: '' } },
    ],
    state: { actors: [{ id: 'pc', name: '老师', items: [], stats: {} },
      { id: 'student', name: '坦塔林恩', items: [], stats: {} }],
      scene: '城堡区', time: '', goals: [], known: [] },
  }
  const m: Module = { id: 'm', title: '深水城', system: 'dnd', entries: [] }
  const save = vi.fn()
  const { container } = render(<MemoryRouter><Game s={s} m={m} save={save} start={vi.fn()} /></MemoryRouter>)
  const log = container.querySelectorAll('article.assistant')
  expect(log).toHaveLength(3)
  expect(log[0]).toHaveTextContent('瓦罗闻声抬头。')
  expect(log[1]).toHaveTextContent('至少有一半得怪他！')
  expect(log[2]).toHaveTextContent('只有一半？')
  expect(log[2]).toHaveTextContent('请坐。')
  expect(container.textContent).not.toContain('\\n')
  expect(new Set(Array.from(log, el => el.id)).size).toBe(3)
  fireEvent.click(log[2].querySelector('button[aria-label="收藏"]')!)
  expect(save.mock.calls[0][0].turns).toEqual([{ ...s.turns[0], favorite: true }, s.turns[1]])
})

it('does not show an old inferred start room while the party is in the study', () => {
  const s: Session = {
    id: 's', moduleId: 'm', title: '深水城', mode: 'solo', turns: [], codexHost: true,
    state: {
      actors: [{ id: 'pc', name: '老师', items: [], stats: { HP: 26 } }],
      scene: '北城区 · 书房', time: '', goals: [], known: [],
      exploration: {
        rooms: [{ id: 'b', name: '地下室', floor: -1, points: [[0, 0], [4, 0], [4, 4]] }],
        tokens: [], links: [], current: 'b', focus: 'b', grid: 'square',
      },
    },
  }
  const m: Module = { id: 'm', title: '深水城', system: 'dnd', entries: [] }
  render(<MemoryRouter><Game s={s} m={m} save={vi.fn()} start={vi.fn()} /></MemoryRouter>)
  expect(screen.queryByText(/地下室/)).toBeNull()
})
