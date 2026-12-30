import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Outlet } from 'react-router-dom'
import { it, expect, vi } from 'vitest'
import Play from './Play'
import { newActor, fork, roll, changes } from './playHelpers'
import type { Session } from './store'

const state = {
  actors: [newActor('coc', 'Jane')],
  goals: [],
  scene: '旧宅',
  time: '',
  known: [{ id: 'x', kind: '人物', name: '管家', text: '未公开秘密', secret: true }],
}
const s: Session = {
  state,
  turns: [{ role: 'assistant', text: '大厅' }],
  mode: 'solo',
  moduleId: 'm',
  id: 's',
  title: '故事',
}
it.each(['/play?module=m&session=s', '/play?session=s'])(
  'opens the correct session and keeps notes and secrets private at %s',
  (url) => {
    const saveSession = vi.fn()
    render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            element={
              <Outlet
                context={{
                  modules: [
                    { id: 'other', entries: [], title: '另一模组' },
                    { id: 'm', entries: state.known, title: '故事' },
                  ],
                  sessions: [s],
                  saveSession,
                }}
              />
            }
          >
            <Route path="/play" element={<Play />} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
    fireEvent.click(screen.getByText('查询'))
    expect(screen.queryByText('未公开秘密')).toBeNull()
    fireEvent.click(screen.getByText('关闭'))
    fireEvent.change(screen.getByLabelText('交互方式'), { target: { value: '笔记' } })
    fireEvent.change(screen.getByLabelText('输入'), { target: { value: '怀疑管家' } })
    fireEvent.click(screen.getByText('发送'))
    expect(saveSession.mock.calls[0][0].turns[1]).toMatchObject({
      text: '怀疑管家',
      note: true,
      privateTo: 'player',
    })
  }
)
it.each([
  '/play?handoff=1&session=gone',
  '/play?session=s&module=other',
  '/play?session=s&module=gone',
  '/play?module=gone&new=1',
])('does not fall back to a different adventure for a stale link at %s', (url) => {
  const modules = ['m', 'other'].map((id) => ({ id, title: id, system: 'coc', entries: [] }))
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Outlet context={{ modules, sessions: [s] }} />}>
          <Route path="/play" element={<Play />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  expect(screen.getByRole('alert')).toHaveTextContent('未找到')
  expect(screen.queryByLabelText('输入')).toBeNull()
  expect(screen.queryByLabelText('模组')).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '返回 AI 带团' }))
  expect(screen.getByLabelText('模组')).toHaveValue('m')
})

it('does not silently switch a Codex launch to another model outside desktop', () => {
  render(
    <MemoryRouter initialEntries={['/play#resume=%E6%95%85%E4%BA%8B']}>
      <Routes>
        <Route
          element={
            <Outlet
              context={{
                modules: [{ id: 'm', title: '故事', system: 'coc', entries: [] }],
                sessions: [s],
              }}
            />
          }
        >
          <Route path="/play" element={<Play />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  expect(screen.getByRole('alert')).toHaveTextContent('仅支持本机桌面版')
  expect(screen.queryByLabelText('输入')).toBeNull()
})

it('forks independently, tracks changes and rejects invalid dice', () => {
  const branch = fork(s, 0, state)
  expect(branch.id).not.toBe(s.id)
  expect(branch.turns).toHaveLength(0)
  expect(s.turns).toHaveLength(1)
  expect(roll('2d6+1', () => 0.5)).toContain('= 9')
  expect(() => roll('0d20')).toThrow()
  expect(
    changes(state, { ...state, actors: [{ ...state.actors[0], stats: { HP: 6 } }] })
  ).toContain('Jane · HP 10 → 6')
  expect(newActor('dnd', 'D').stats.AC).toBe(10)
})
import Game from './PlayGame'
import * as store from './store'
import { waitFor } from '@testing-library/react'
const m: store.Module = { id: 'm', title: '模组', system: 'coc', entries: [] }
it('offers recovery for a missing opening without starting a narrator', () => {
  const savedRevision = vi.fn()
  render(
    <MemoryRouter>
      <Game s={s} m={m} save={vi.fn()} start={vi.fn()} savedRevision={savedRevision} fromCodex />
    </MemoryRouter>
  )
  expect(screen.getByText('补充模组')).toHaveAttribute('href', '/prep?module=m')
  expect(screen.getByText('另选存档')).toHaveAttribute('href', '/play')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(savedRevision).not.toHaveBeenCalled()
})
it('retries in a branch from the state before the replaced turn', async () => {
  const start = vi.fn()
  const act = vi
    .spyOn(store, 'act')
    .mockResolvedValue({ turns: [{ role: 'assistant', text: '新回复' }], state })
  const original: Session = {
    ...s,
    state: { ...state, scene: '楼上' },
    turns: [
      ...s.turns,
      { role: 'user', text: '上楼', before: state },
      { role: 'assistant', text: '旧回复' },
    ],
  }
  render(
    <MemoryRouter>
      <Game s={original} m={m} save={vi.fn()} start={start} />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: '编辑重试' }))
  fireEvent.change(screen.getByLabelText('修改内容'), { target: { value: '下楼' } })
  fireEvent.click(screen.getByText('保留原存档，在新分支重试'))
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  const branch = start.mock.calls[0][0] as Session
  expect(branch.id).not.toBe(s.id)
  expect(branch.turns.map((t) => t.text)).toEqual(['大厅', '下楼', '新回复'])
  expect(act.mock.calls[0][1].state.scene).toBe('旧宅')
  expect(original.turns[1].text).toBe('上楼')
  act.mockRestore()
})
it('saves associations as private conjecture, separate from known facts', () => {
  const save = vi.fn()
  const known = ['钥匙', '地下室'].map((name) => ({ id: name, kind: '线索', name, text: '' }))
  render(
    <MemoryRouter>
      <Game s={{ ...s, state: { ...state, known } }} m={m} save={save} start={vi.fn()} />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByText('线索关联与推测'))
  fireEvent.change(screen.getByLabelText('第一条线索'), { target: { value: '钥匙' } })
  fireEvent.change(screen.getByLabelText('第二条线索'), { target: { value: '地下室' } })
  fireEvent.change(screen.getByLabelText('我的推测'), { target: { value: '可能打开' } })
  fireEvent.click(screen.getByText('保存私人推测'))
  expect(save.mock.calls[0][0].turns[1]).toMatchObject({
    text: '钥匙 ↔ 地下室\n可能打开',
    note: true,
    privateTo: 'player',
  })
})
import { exampleSession } from './exampleAdventure'
it('keeps example branches independent and reveals clues in order', () => {
  for (const mode of ['solo', 'party', 'assist'] as const) {
    const session = exampleSession(mode)
    expect(session.state.actors).toHaveLength(mode === 'party' ? 2 : 1)
    expect(session.turns[0].before?.known).toHaveLength(0)
    expect(session.state.known).toHaveLength(3)
    expect(session.state.goals).toHaveLength(0)
    expect(session.turns.some((t) => t.favorite)).toBe(true)
  }
})
