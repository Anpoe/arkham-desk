import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi, afterEach } from 'vitest'
import api from '../../api/client'
import DeskFloat from './DeskFloat'
import { sourcePages } from './moduleResources'

afterEach(() => {
  vi.restoreAllMocks()
})
it('asks before claiming, stays on the page and keeps cancellation available', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ ticket: 't' })
    .mockResolvedValueOnce({ pair: 'p' })
    .mockResolvedValue({ status: 'waiting', phase: 'workspace', detail: '查询模组' })
  render(
    <MemoryRouter>
      <DeskFloat bottom={0} />
    </MemoryRouter>
  )
  const allow = await screen.findByRole('button', { name: '允许连接' })
  expect(post).toHaveBeenCalledTimes(1)
  fireEvent.click(allow)
  expect(post).toHaveBeenCalledWith('/table/host/desk', { ticket: 't', prep_images: true })
  await screen.findByText('查询模组')
  fireEvent.click(screen.getByLabelText('收起 MCP 工作台'))
  fireEvent.click(screen.getByLabelText('展开 MCP 工作台'))
  fireEvent.click(screen.getByText('断开连接'))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/table/host/desk', { pair: 'p', cancel: true })
  )
})
it('keeps appendix pages independent of the story interval', () => {
  const d = { id: 'b', title: 'book', text: '【第8页】x【第11页】y' }
  expect(sourcePages(d)).toEqual([8, 11])
  expect(sourcePages({ ...d, first: 8, last: 14 })).toEqual([8, 9, 10, 11, 12, 13, 14])
  expect(sourcePages({ ...d, first: 8, last: 14, selectedPages: [221, 11, 8, 8] })).toEqual([
    8, 11, 221,
  ])
  expect(sourcePages({ ...d, first: 16, last: 22 })).toEqual([16, 17, 18, 19, 20, 21, 22])
})
