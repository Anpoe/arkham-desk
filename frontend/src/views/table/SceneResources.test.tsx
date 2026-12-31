import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { SceneResources, Clip, PlanProvider, EntryResources } from './SceneResources'
import EntryDialog from './EntryDialog'
import BattleSetup from './BattleSetup'
import { DeploymentMap } from './PlanEditor'
import { planIndex, savePlan, type ScenePlan } from './scenePlans'
import type { Module } from './store'
vi.mock('./usePropArt', () => ({ useQueue: () => ({}), useImage: () => null }))
const a: ScenePlan = {
  id: 'p',
  name: '互动信件',
  kind: 'panel',
  entries: ['1'],
  media: [],
  trigger: '读信',
  related: [],
  panel: { schema: 1, mode: 'dialog', kind: 'document', text: '一封信' },
}
const b: ScenePlan = {
  id: 'b',
  name: '会面',
  kind: 'battle',
  entries: ['1'],
  media: [],
  trigger: '遇敌',
  related: ['p'],
  units: [{ side: '敌方', x: 50, y: 40, hidden: true }],
}
const m: Module = {
  id: 'm',
  title: '水城',
  system: 'dnd',
  editedAt: 0,
  entries: [
    { id: '1', name: '信', kind: '线索', text: '信封' },
    { id: '2', name: '路人', kind: 'NPC', text: '', links: [{ label: '知道', to: '1' }] },
  ],
  scenePlans: [a],
}
it('marks only directly attached entries', () => {
  render(
    <PlanProvider m={m} edit={vi.fn()}>
      <Clip id="1" />
      <Clip id="2" />
      <EntryResources entry={m.entries[0]} />
      <EntryResources entry={m.entries[1]} />
    </PlanProvider>
  )
  expect(screen.getAllByLabelText('有关联附件')).toHaveLength(1)
  expect(screen.getAllByLabelText('关联资源')).toHaveLength(1)
  expect(screen.getByText('互动信件')).toBeTruthy()
})
it('keeps reverse links consistent without mutating the original and flags missing assets', () => {
  const next = { ...m, ...savePlan(m, b) }
  expect(planIndex(next).links(a)).toEqual([b])
  expect(savePlan(next, b, true).scenePlans).toEqual([a])
  expect(a.related).toEqual([])
  expect(planIndex(m).issues({ ...b, media: ['map:missing'] })).toContain('素材缺失')
})
it('moves a selected marker from the keyboard and indicates visibility', () => {
  const move = vi.fn()
  render(<DeploymentMap m={m} p={b} selected={0} move={move} select={vi.fn()} />)
  fireEvent.keyDown(screen.getByLabelText(/方向键/), { key: 'ArrowLeft' })
  expect(move).toHaveBeenCalledWith(49, 40)
  expect(screen.getByLabelText(/敌方 1 隐藏/)).toBeTruthy()
})

it('separates map and material actions while keeping cross-shelf links', () => {
  const locate = vi.fn()
  const view = (shelf: '地图' | '素材') => (
    <PlanProvider m={{ ...m, scenePlans: [a, b] }} edit={vi.fn()}>
      <SceneResources
        key={shelf}
        shelf={shelf}
        scene=""
        setScene={vi.fn()}
        target=""
        inspect={vi.fn()}
        choose={vi.fn()}
        locate={locate}
      />
    </PlanProvider>
  )
  const { rerender } = render(view('素材'))
  expect(screen.getByLabelText('编辑 互动信件')).toBeTruthy()
  expect(screen.getByLabelText('删除方案 互动信件')).toBeTruthy()
  expect(screen.queryByLabelText('编辑 会面')).toBeNull()
  fireEvent.click(screen.getByText('会面'))
  expect(locate).toHaveBeenCalledWith(b)
  rerender(view('地图'))
  expect(screen.queryByLabelText('编辑 会面')).toBeNull()
  expect(screen.queryByRole('button', { name: '战斗遭遇' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '编辑地图' }))
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(screen.getByLabelText('部署方案')).toHaveValue(b.id)
  expect(screen.getByText('添加棋子')).toBeVisible()
  expect(screen.queryByLabelText('编辑 互动信件')).toBeNull()
  expect(screen.queryByRole('button', { name: '互动道具' })).toBeNull()
})

it('filters original maps and deployments in the same gallery by scene, type and text', () => {
  const module: Module = {
    ...m,
    entries: [{ kind: '场景', id: '1', name: '城门', text: '' }],
    resources: [
      { kind: 'map', id: 'west', title: '西门图' },
      { kind: 'map', id: 'east', title: '东门图' },
    ],
    scenePlans: [{ ...b, media: ['map:west'], related: [] }],
  }
  render(
    <MemoryRouter>
      <PlanProvider m={module} edit={vi.fn()}>
        <SceneResources
          shelf="地图"
          scene="1"
          setScene={vi.fn()}
          target=""
          inspect={vi.fn()}
          choose={vi.fn()}
          locate={vi.fn()}
        />
      </PlanProvider>
    </MemoryRouter>
  )
  expect(screen.getByText('西门图')).toBeTruthy()
  expect(screen.queryByText('东门图')).toBeNull()
  expect(screen.getByText('2 项')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('资源类型'), { target: { value: 'file:map' } })
  expect(screen.queryByLabelText('编辑 会面')).toBeNull()
  expect(screen.getByText('1 项')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '东门' } })
  expect(screen.getByText('没有匹配的资源')).toBeTruthy()
})

it('removes only the selected encounter and reverse links after confirmation', () => {
  const edit = vi.fn()
  const other = { ...b, id: 'other', name: '埋伏', media: ['map:west'] }
  const module: Module = {
    ...m,
    resources: [{ id: 'west', kind: 'map', title: '西门' }],
    scenePlans: [{ ...a, related: ['b', 'other'] }, { ...b, media: ['map:west'] }, other],
  }
  render(<BattleSetup m={module} edit={edit} source="west" />)
  fireEvent.change(screen.getByLabelText('部署方案'), { target: { value: 'other' } })
  fireEvent.click(screen.getByLabelText('删除遭遇 埋伏'))
  expect(edit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '删除遭遇' }))
  expect(edit).toHaveBeenCalledWith({
    scenePlans: [{ ...a, related: ['b'] }, module.scenePlans![1]],
  })
})
it('recovers a failed map without reopening or moving pieces', () => {
  vi.useFakeTimers()
  try {
    const module: Module = { ...m, resources: [{ id: 'west', kind: 'map', title: '西门' }] }
    const move = vi.fn()
    render(<DeploymentMap m={module} p={{ ...b, media: ['map:west'] }} move={move} />)
    fireEvent.error(screen.getByAltText('西门'))
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByAltText('西门').getAttribute('src')).toContain('retry=1')
    fireEvent.error(screen.getByAltText('西门'))
    fireEvent.click(screen.getByText('重新加载'))
    fireEvent.load(screen.getByAltText('西门'))
    expect(screen.queryByText('重新加载')).toBeNull()
    expect(move).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('uses the full dialog width for three related entries with the media rail hidden', () => {
  const cards = [...m.entries, { ...m.entries[1], id: '3', name: '守卫' }]
  render(
    <MemoryRouter>
      <EntryDialog
        m={{ ...m, entries: cards }}
        cards={cards}
        close={vi.fn()}
        remove={vi.fn()}
        inspect={vi.fn()}
      />
    </MemoryRouter>
  )
  const dialog = screen.getByRole('dialog')
  const reader = dialog.firstElementChild as HTMLElement
  expect(dialog.querySelector('aside')?.hidden).toBe(true)
  expect(reader.querySelectorAll('.record-sheet')).toHaveLength(3)
  expect(reader.style.maxWidth).toBe(dialog.style.maxWidth)
})

it.each([false, true])(
  'shows media next to desktop cards or tucked inside mobile cards (mobile=%s)',
  (mobile) => {
    const match = window.matchMedia
    const spy = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...match(query),
      matches: mobile && query.includes('max-width'),
    }))
    try {
      const view = (index: number) => (
        <PlanProvider m={m} edit={vi.fn()}>
          <EntryDialog
            m={m}
            cards={[m.entries[index]]}
            close={vi.fn()}
            remove={vi.fn()}
            edit={vi.fn()}
            inspect={vi.fn()}
          />
        </PlanProvider>
      )
      const { rerender } = render(view(0))
      if (mobile) {
        expect(screen.queryByLabelText('关联资源')).toBeNull()
        expect(screen.queryByLabelText('添加附件 信')).toBeNull()
        fireEvent.click(screen.getByLabelText('查看素材 信'))
        expect(screen.getByLabelText('添加附件 信')).toBeTruthy()
      }
      const resources = screen.getByLabelText('关联资源')
      expect(!!resources.closest('.record-sheet')).toBe(mobile)
      expect(!!resources.closest('aside')).toBe(!mobile)
      rerender(view(1))
      expect(screen.queryByLabelText('关联资源')).toBeNull()
    } finally {
      spy.mockRestore()
    }
  }
)

it('opens campaign and combat cards with the same attachments but no authoring controls', () => {
  const source: Module = {
    ...m,
    resources: [{ kind: 'gallery', id: 'ref', title: '信件', entryId: '1' }],
  }
  render(
    <MemoryRouter>
      <EntryDialog
        m={source}
        cards={[m.entries[0]]}
        inspect={vi.fn()}
        close={vi.fn()}
        remove={vi.fn()}
      />
    </MemoryRouter>
  )
  const clip = screen.getByRole('button', { name: /素材 信/ })
  if (clip.getAttribute('aria-expanded') === 'false') fireEvent.click(clip)
  expect(screen.getByAltText('信件').getAttribute('src')).toContain('/maps/ref/file')
  expect(screen.getByText(a.name)).toBeTruthy()
  expect(screen.queryByLabelText('编辑 ' + a.name)).toBeNull()
})
