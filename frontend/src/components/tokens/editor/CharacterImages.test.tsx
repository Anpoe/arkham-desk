import { afterEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import TokenSourcePicker from './TokenSourcePicker'

vi.mock('../../../api', () => ({
  characters: {
    list: vi.fn().mockResolvedValue({
      characters: [
        { id: 'a', name: 'Ada', portrait_path: 'a.png', portrait_version: 7 },
        { id: 'b', name: 'Bob' },
      ],
    }),
    portraitUrl: (id: string, v: number) => '/portrait/' + id + '?v=' + v,
  },
}))
vi.mock('../../images/ImageSourceBrowser', () => ({ default: () => null, TOKEN_SOURCE_TYPES: [] }))
afterEach(() => vi.unstubAllGlobals())
it('offers only characters with portraits and imports the versioned original', async () => {
  const onFile = vi.fn()
  const fetchImage = vi
    .fn()
    .mockResolvedValue({ ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) })
  vi.stubGlobal('fetch', fetchImage)
  render(<TokenSourcePicker onFile={onFile} onPickSource={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Characters' }))
  const ada = await screen.findByRole('button', { name: 'Ada' })
  expect(screen.queryByText('Bob')).toBeNull()
  await userEvent.click(ada)
  expect(fetchImage).toHaveBeenCalledWith('/portrait/a?v=7', expect.anything())
  await waitFor(() =>
    expect(onFile).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/png', size: 3 }))
  )
})
