import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
import { expect, it, vi, afterEach } from 'vitest'
import api from '../../api/client'
import WorldDesk from './WorldDesk'

afterEach(() => vi.restoreAllMocks())
const state = {
  revision: 4,
  generation: 'epoch',
  manual: true,
  origin: '1925-10-17 21:35',
  minute: 0,
  rows: [
    {
      kind: '人物',
      subject: '威廉医生',
      slot: '首领',
      view: '判断',
      value: '镇长',
      basis: '听说',
      source: 1,
      at: 0,
    },
  ],
  people: [],
  timeline: [],
  plans: [],
  appointments: [],
}
async function open(manual = true) {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ ...state, manual, rows: manual ? state.rows : [] } as never)
  const refresh = vi.fn()
  render(
    <WorldDesk branch="s" revision={async () => 4} refresh={refresh} disabled={false}>
      仓库
    </WorldDesk>
  )
  fireEvent.click(screen.getByRole('button', { name: '世界记录与日历' }))
  await screen.findByRole('searchbox')
  return { post, refresh }
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
it('separates private knowledge and posts corrections against the inspected revision', async () => {
  const { post, refresh } = await open()
  click(/威廉医生/)
  expect(screen.getByText('镇长')).toBeVisible()
  click('修正')
  fireEvent.change(screen.getByLabelText('内容'), { target: { value: '另有其人' } })
  click('保存记录')
  await waitFor(() => expect(refresh).toHaveBeenCalledWith(4))
  expect(post).toHaveBeenLastCalledWith(
    '/table/world',
    expect.objectContaining({
      revision: 4,
      generation: 'epoch',
      action: 'record_world',
      args: expect.objectContaining({ subject: '威廉医生', value: '另有其人' }),
    })
  )
})
it('presents the actual interruption and retains the remaining agenda', async () => {
  const { post } = await open()
  click('日历')
  click('休息')
  fireEvent.change(screen.getByLabelText('休息时长（小时）'), { target: { value: 72 } })
  post.mockResolvedValueOnce({ ...state, minute: 265, stopped: '旅馆失火', revision: 5 } as never)
  click('开始推进')
  expect(await screen.findByRole('alert')).toHaveTextContent('旅馆失火')
  expect(screen.getByText(/周日 02:00/)).toBeVisible()
  expect(post).toHaveBeenLastCalledWith(
    '/table/world',
    expect.objectContaining({ action: 'advance_time', args: { minutes: 4320, start: '' } })
  )
})
it('keeps scheduling and private editing out of the player projection', async () => {
  await open(false)
  const panel = within(screen.getByRole('dialog'))
  expect(panel.queryByText('新增记录')).toBeNull()
  click('日历')
  expect(panel.queryByText('新增日程')).toBeNull()
  expect(panel.queryByText('休息')).toBeNull()
})
