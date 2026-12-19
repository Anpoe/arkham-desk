import { MemoryRouter } from 'react-router-dom'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { characters } from '../../api'
import Setup from './PlaySetup'

afterEach(() => {
  vi.restoreAllMocks()
})
it('requires an existing card and loads it at entry', async () => {
  const card = {
    id: 'one',
    name: '调查员',
    schema_ref: 'call-of-cthulhu-7e',
    data: { hp_current: 8 },
  }
  vi.spyOn(characters, 'list').mockResolvedValue({ characters: [card] } as Awaited<
    ReturnType<typeof characters.list>
  >)
  const get = vi
    .spyOn(characters, 'get')
    .mockResolvedValue(card as Awaited<ReturnType<typeof characters.get>>)
  const start = vi.fn()
  render(
    <MemoryRouter>
      <Setup start={start} mode="solo" m={{ id: 'm', title: '雾港', system: 'coc', entries: [] }} />
    </MemoryRouter>
  )
  const enter = screen.getByText('进入跑团') as HTMLButtonElement
  expect(enter.disabled).toBe(true)
  expect(screen.queryByLabelText('角色名')).toBeNull()
  expect(screen.getByText('去角色页创建').getAttribute('href')).toBe('/characters')
  fireEvent.change(await screen.findByLabelText('绑定角色卡'), { target: { value: 'one' } })
  get.mockRejectedValueOnce(new Error('deleted'))
  fireEvent.click(enter)
  await screen.findByRole('alert')
  expect(start).not.toHaveBeenCalled()
  fireEvent.click(enter)
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0][0].state.actors[0]).toMatchObject({
    link: { id: 'one' },
    stats: { HP: 8 },
  })
})
