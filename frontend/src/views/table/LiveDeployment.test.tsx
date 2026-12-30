import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import LiveDeployment from './LiveDeployment'
import { field, type Grid } from './battleGrid'
import type { LiveBoard } from './store'

const grid: Grid = {
  source: 'map:m',
  w: 10,
  h: 10,
  ox: 0,
  oy: 0,
  mode: 'strict',
  scale: 5,
  unit: '英尺',
  blocked: [44],
  cover: [35],
  rough: [46],
  walls: [],
}
const pc = {
  side: '玩家',
  number: 1,
  active: true,
  mine: true,
  token: null,
  down: false,
  x: 25,
  y: 45,
}
const enemy = { side: '敌方', number: 3, active: false, token: null, down: false, x: 65, y: 45 }
const board: LiveBoard = {
  image: 'm',
  scene: '大厅',
  revision: 'r',
  round: 1,
  canAct: true,
  remaining: 30,
  grid,
  units: [pc, enemy],
}

it('matches the host route, including corner clearance, terrain, range and sight', () => {
  const geo = field(grid)
  const path = geo.routes(pc, board.units, 30).to({ x: 55, y: 45 })
  expect(path?.cost).toBe(20)
  expect(path?.path).toHaveLength(4)
  expect(geo.aim(pc, enemy)).toEqual({ sight: false, distance: 20, cover: false })
  expect(geo.routes(pc, board.units, 10).to({ x: 55, y: 45 })).toBeUndefined()
  const walls = field({ ...grid, walls: [[4, 0, 4, 10]] })
  expect(walls.routes(pc, [], 100).to(enemy)).toBeUndefined()
  expect(walls.routes(enemy, [], 10).to({ x: 55, y: 35 })?.cost).toBe(5)
  expect(walls.routes({ x: 55, y: 45 }, [], 10).to(enemy)?.cost).toBe(10)
  const partial = field({ ...grid, w: 9.4, ox: 0.8, oy: 0.3 })
  for (const p of [pc, enemy, { x: 0, y: 0 }, { x: 100, y: 100 }]) {
    expect(partial.cell(partial.position(partial.cell(p)))).toBe(partial.cell(p))
  }
})
it('sends only confirmed actions, keeps visible numbers and invalidates stale selections', () => {
  const submit = vi.fn()
  const { rerender } = render(<LiveDeployment board={board} pending={false} submit={submit} />)
  const mine = screen.getByRole('button', { name: /自己/ })
  fireEvent.click(mine)
  fireEvent.keyDown(mine, { key: 'ArrowRight' })
  fireEvent.click(screen.getByText('取消'))
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '敌方 · 3' }))
  expect(screen.getByText('确认近战')).toBeDisabled()
  fireEvent.keyDown(mine, { key: 'Escape' })
  fireEvent.keyDown(mine, { key: 'ArrowLeft' })
  fireEvent.click(screen.getByText('确认移动'))
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ x: 15, y: 45, revision: 'r', kind: 'move' }),
    expect.any(String)
  )
  fireEvent.keyDown(mine, { key: 'ArrowRight' })
  rerender(<LiveDeployment board={{ ...board, revision: 's' }} pending={false} submit={submit} />)
  expect(screen.getByText('确认移动')).toBeDisabled()
})
