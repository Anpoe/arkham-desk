import { it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import LinkPreparedModule from './LinkPreparedModule'
import CampaignCard from './CampaignCard'
const m = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  context: vi.fn(),
  read: vi.fn(),
  list: vi.fn(),
  done: vi.fn(),
}))
vi.mock('../../api', () => ({
  client: { get: m.get },
  default: { get: m.get, post: m.post },
  campaigns: { list: m.list, bannerUrl: () => '/banner' },
}))
vi.mock('./HostSources', () => ({ read: m.read, context: m.context }))
vi.mock('./WikiMarkdown', () => ({ default: () => null }))
const props = { cid: 'a', actor: 'u', campaignName: 'Harbor', onLinked: m.done }
const origin = { kind: 'module', page: 1, digest: 'd', source_id: '12345678B' }
const library = {
  campaign_id: 'a',
  actor: 'u',
  generation: 'g',
  revision: 3,
  modules: ['12345678A', '12345678B', 'empty'].map((id) => ({
    id,
    title: 'Dock',
    places: 0,
    people: 0,
    scenes: id === 'empty' ? 0 : 1,
  })),
}
let saved = false
beforeEach(() => {
  vi.resetAllMocks()
  saved = false
  m.list.mockResolvedValue(
    ['a', 'b'].map((id) => ({ id, name: 'Harbor', owner_id: 'u', created_at: '2026-01-01' }))
  )
  m.context.mockResolvedValue({ actor: 'u', generation: 'g', writable: true })
  m.read.mockImplementation(async () => (saved ? [origin] : []))
  m.get.mockImplementation(async (url: string) =>
    url === '/campaigns/{campaign_id}/hosting/module-index'
      ? library
      : { ...origin, linked_pages: saved ? { a: 1 } : {} }
  )
  m.post.mockImplementation(async () => {
    saved = true
    return origin
  })
})
const btn = (name: string) => screen.getByRole('button', { name })
const tree = (cid = 'a') => (
  <MemoryRouter>
    <LinkPreparedModule {...props} cid={cid} />
  </MemoryRouter>
)
async function start(id = '12345678B') {
  const r = render(tree())
  fireEvent.click(btn('Link prepared module'))
  const sel = await screen.findByRole('combobox')
  await userEvent.selectOptions(sel, id)
  return r
}
it('only posts selected ID and current campaign once, then closes after readback', async () => {
  await start()
  expect(screen.getByText(/Scenes 1/)).toBeVisible()
  expect(screen.getByText(/#a · Harbor/)).toBeVisible()
  const b = btn('Confirm link')
  fireEvent.click(b)
  fireEvent.click(b)
  await waitFor(() => expect(m.done).toHaveBeenCalledTimes(1))
  expect(m.post.mock.calls).toStrictEqual([
    [
      '/campaigns/a/hosting/origins',
      { ...origin, actor: 'u', generation: 'g', expected_page: 0, request_id: expect.any(String) },
    ],
  ])
  expect(m.read).toHaveBeenLastCalledWith('a')
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('cancel and stale campaign do not write', async () => {
  const r = await start()
  fireEvent.click(btn('Cancel'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(btn('Link prepared module'))
  await screen.findByRole('combobox')
  r.rerender(tree('b'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(m.post).not.toHaveBeenCalled()
})
it.each(['empty', 'linked'])('blocks %s', async (kind) => {
  saved = kind === 'linked'
  await start(saved ? '12345678B' : 'empty')
  expect(screen.queryByText('Confirm link')).toBeNull()
  expect(m.post).not.toHaveBeenCalled()
})
it('read failure and retry', async () => {
  m.read.mockRejectedValueOnce(Error())
  render(tree())
  fireEvent.click(btn('Link prepared module'))
  await screen.findByRole('alert')
  fireEvent.click(btn('Reload'))
  await screen.findByRole('combobox')
  expect(m.post).not.toHaveBeenCalled()
})
it('stale revision blocks submit', async () => {
  await start()
  m.get.mockResolvedValueOnce(origin).mockResolvedValueOnce({ ...library, revision: 4 })
  fireEvent.click(btn('Confirm link'))
  await screen.findByRole('alert')
  expect(m.post).not.toHaveBeenCalled()
})
it('no replay when uncertain, read only after close and reopen', async () => {
  await start()
  m.post.mockRejectedValueOnce({ status: 503 })
  fireEvent.click(btn('Confirm link'))
  await screen.findByRole('alert')
  expect(m.done).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Close'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(btn('Link prepared module'))
  saved = true
  fireEvent.click(await screen.findByRole('button', { name: 'Check link' }))
  await waitFor(() => expect(m.done).toHaveBeenCalledTimes(1))
  expect(m.post).toHaveBeenCalledTimes(1)
})
it('only personal cards show Enter and keep Notes separate', () => {
  const c = { id: 'a', owner_id: 'u', name: 'Harbor', is_gm_campaign: false, has_banner: true }
  const card = (gm = false) => (
    <MemoryRouter>
      <CampaignCard
        userId="u"
        campaign={
          { ...c, is_gm_campaign: gm } as unknown as import('../../api').Schema<'CampaignOut'>
        }
      />
    </MemoryRouter>
  )
  const r = render(card())
  expect(screen.getByText('Enter campaign')).toHaveAttribute('href', '/campaigns/a/overview')
  expect(screen.getByRole('link', { name: 'Open the notes for Harbor' })).toHaveAttribute(
    'href',
    '/campaigns/a/notes'
  )
  r.rerender(card(true))
  expect(screen.queryByText('Enter campaign')).toBeNull()
})
it('empty library offers prep without a write', async () => {
  m.get.mockResolvedValue({ ...library, modules: [] })
  render(tree())
  fireEvent.click(btn('Link prepared module'))
  expect(await screen.findByRole('link', { name: 'Go to prep' })).toHaveAttribute('href', '/prep')
  expect(m.post).not.toHaveBeenCalled()
})
it('rejects the wrong library actor before disclosure', async () => {
  m.get.mockResolvedValue({ ...library, actor: 'other' })
  render(tree())
  fireEvent.click(btn('Link prepared module'))
  await screen.findByRole('alert')
  expect(screen.queryByText(/Dock/)).toBeNull()
  expect(m.post).not.toHaveBeenCalled()
})
it('blocks an association made in a second window', async () => {
  await start()
  saved = true
  fireEvent.click(btn('Confirm link'))
  await screen.findByRole('alert')
  expect(m.post).not.toHaveBeenCalled()
  expect(m.done).not.toHaveBeenCalled()
})
it('requires readback even on 200', async () => {
  m.post.mockResolvedValue({})
  await start()
  fireEvent.click(btn('Confirm link'))
  await screen.findByRole('alert')
  expect(m.done).not.toHaveBeenCalled()
  expect(m.post).toHaveBeenCalledTimes(1)
})

it('never uses a module index returned for another campaign', async () => {
  m.get.mockResolvedValue({ ...library, campaign_id: 'b' })
  render(tree())
  fireEvent.click(btn('Link prepared module'))
  await screen.findByRole('alert')
  expect(screen.queryByText(/Dock/)).toBeNull()
  expect(m.post).not.toHaveBeenCalled()
})
