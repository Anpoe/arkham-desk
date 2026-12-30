import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import api from '../../api/client'
import ExplorationMap, { type PlayerMap } from './ExplorationMap'
import { Workshop, prepareMaps } from './MapWorkshop'
import type { Module } from './store'

const room = {
  id: 'a',
  floor: 1,
  name: '大厅',
  points: [
    [0, 0],
    [6, 0],
    [6, 4],
    [0, 4],
  ],
  visible: true,
} as PlayerMap['rooms'][number]
const map: PlayerMap = {
  current: 'a',
  focus: 'a',
  rooms: [room],
  grid: 'free',
  tokens: [{ room: 'a', name: '我' }],
  links: [
    {
      id: 'east',
      a: 'a',
      b: null,
      kind: 'door',
      name: '',
      locked: true,
      opened: false,
      canMove: false,
    },
  ],
}
const m: Module = {
  id: 'module',
  title: '老宅',
  system: 'coc',
  entries: [],
  source: '大厅通往书房。',
}
afterEach(() => vi.restoreAllMocks())

it('uses a public ordinal for the door, offering an action without opening it', () => {
  const choose = vi.fn()
  const { rerender } = render(<ExplorationMap map={map} disabled={false} choose={choose} />)
  fireEvent.click(screen.getByRole('button', { name: '开锁' }))
  expect(choose).toHaveBeenCalledWith('我尝试开锁「门 1 · 上锁」')
  const trigger = screen.getByRole('button', { name: /大厅/ })
  fireEvent.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(trigger)
  rerender(<ExplorationMap map={map} disabled choose={choose} />)
  expect(screen.getByRole('button', { name: '开锁' })).toBeDisabled()
  expect(document.body.textContent).not.toContain('east')
})

it('persists only the version reference and reuses VTT undo and redo', async () => {
  const plan = {
    start: 'a',
    rooms: [room],
    links: [],
    grid: 'free',
    unit: 'm',
    notes: [],
    sourceId: '',
    walls: [],
    lights: [],
    pixels: 1,
    offset: [0, 0],
  }
  const edit = vi.fn()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ plan, version: 'v1' })
    .mockResolvedValueOnce({ plan, version: 'v2' })
  render(<Workshop m={m} edit={edit} />)
  fireEvent.click(screen.getByText('从文字推断区域'))
  const field = await screen.findByLabelText('名称')
  fireEvent.change(field, { target: { value: '起居室' } })
  fireEvent.click(screen.getByLabelText('撤销'))
  expect(field).toHaveValue('大厅')
  fireEvent.click(screen.getByLabelText('重做'))
  expect(field).toHaveValue('起居室')
  fireEvent.click(screen.getByText('保存并用于新团'))
  await waitFor(() => expect(edit).toHaveBeenCalledWith({ mapVersion: 'v2', mapVersions: ['v2'] }))
  expect(post.mock.calls[1][1]).toMatchObject({ plan: { rooms: [{ name: '起居室' }] } })
})

it('background prep skips transitions, can abort, and retains the previous version', async () => {
  const spy = vi.spyOn(api, 'post').mockResolvedValue({ version: 'next' })
  const ctl = new AbortController()
  expect(await prepareMaps({ ...m, source: '离开。' }, ctl.signal)).toEqual({})
  expect(spy).not.toHaveBeenCalled()
  expect(await prepareMaps({ ...m, mapVersion: 'old' }, ctl.signal)).toEqual({
    mapVersion: 'next',
    mapVersions: ['old', 'next'],
  })
  expect(spy.mock.calls[0][1]).toMatchObject({ background: true, action: 'prepare' })
  ctl.abort()
  await expect(prepareMaps(m, ctl.signal)).rejects.toThrow()
})

it('keeps a late drawing on its original temporary room', async () => {
  let complete!: (value: unknown) => void
  vi.spyOn(api, 'post')
    .mockResolvedValueOnce({ enabled: true })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const props = { branch: 'story', choose: vi.fn(), disabled: false }
  const { rerender, container } = render(
    <ExplorationMap {...props} map={{ ...map, rooms: [{ ...room, art: 'yard' }] }} />
  )
  fireEvent.click(await screen.findByText('补绘'))
  rerender(<ExplorationMap {...props} map={map} />)
  complete({ tile: 'test' })
  await waitFor(() => expect(container.querySelector('image')).toBeNull())
  expect(screen.queryByText('补绘')).toBeNull()
})
