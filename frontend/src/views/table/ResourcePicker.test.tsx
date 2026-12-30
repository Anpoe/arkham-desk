import { fireEvent, render, screen } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import ResourcePicker from './ResourcePicker'
vi.mock('../../api', () => ({
  client: { get: async () => ({ page_count: 20 }) },
  campaigns: {
    searchResources: async (_query: string, type: string) => [
      {
        name: type === 'book' ? '剧本' : '村庄',
        resource_id: 'abc',
        resource_type: type,
        subtitle: '城堡',
      },
    ],
  },
  mediaUrl: (p: string) => '/api' + p,
}))
it('retains books and page ranges across media tabs', async () => {
  const confirm = vi.fn()
  render(<ResourcePicker value={[]} onConfirm={confirm} onClose={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: '剧本' }))
  const first = await screen.findByLabelText('剧本 起始页')
  fireEvent.change(first, { target: { value: '21' } })
  expect(screen.getByRole('button', { name: /确认选择/ })).toBeDisabled()
  fireEvent.change(first, { target: { value: '5' } })
  expect(screen.getByRole('button', { name: 'Books' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Maps' }))
  fireEvent.click(await screen.findByRole('button', { name: '村庄' }))
  fireEvent.click(screen.getByRole('button', { name: /确认选择/ }))
  expect(confirm).toHaveBeenCalledWith([
    expect.objectContaining({ kind: 'book', first: 5, last: 20 }),
    expect.objectContaining({ kind: 'map', title: '村庄' }),
  ])
})

it('fetches the full page count without expanding restored excerpts', async () => {
  const confirm = vi.fn()
  const book = { id: 'abc', kind: 'book' as const, title: '剧本', first: 5, last: 9 }
  render(<ResourcePicker value={[book]} onConfirm={confirm} onClose={vi.fn()} />)
  await screen.findByText(/页 \/ 20/)
  fireEvent.click(screen.getByRole('button', { name: /确认选择/ }))
  expect(confirm).toHaveBeenCalledWith([{ ...book, pages: 20 }])
})
