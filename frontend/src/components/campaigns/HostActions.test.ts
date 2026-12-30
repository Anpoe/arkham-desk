import { it, expect, vi } from 'vitest'
import { writeAction, reconcile } from './HostActions'
import { client } from '../../api'
import type { Host } from './stageModel'

vi.mock('../../api', () => ({ client: { get: vi.fn(), post: vi.fn() } }))
it('checks the exact receipt on a lost 503 response without a second submission', async () => {
  const before = {
    actor: 'owner',
    campaign_id: 'camp',
    generation: 'demo',
    revision: 1,
    receipts: [],
  } as unknown as Host
  const note = {
    action: 'note' as const,
    session_id: 'one',
    request_id: 'original',
    body: 'promise',
  }
  const receipt = { ...note, revision: 2, record_id: 'saved' }
  const after = { ...before, revision: 2, receipts: [receipt] }
  vi.mocked(client.post).mockRejectedValueOnce({ status: 503 })
  vi.mocked(client.get).mockResolvedValueOnce(after)
  const result = await writeAction(before, note)
  expect(result.recovered).toBe(true)
  expect(result.receipt).toMatchObject({ request_id: 'original', record_id: 'saved' })
  expect(reconcile(after)).toEqual({ changed: false, pending: undefined })
  expect(client.post).toHaveBeenCalledTimes(1)
})
