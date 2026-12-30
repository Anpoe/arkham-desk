import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import api from '../../api/client'
import { Consent } from './PrepConsent'
import { Proposals } from './PrepProposals'
import { Delivery } from './PrepDelivery'

const m = {
  id: 'edition',
  title: '灰港',
  system: 'coc' as const,
  entries: [{ id: 'doc', kind: '人物', name: '镇医', text: '医生' }],
}
function mount() {
  const refreshSaved = vi.fn()
  const close = vi.fn()
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<Outlet context={{ refreshSaved, savedRevision: async () => 4 }} />}>
          <Route
            path="/"
            element={
              <>
                <Delivery id="t" count={5} disabled={false} onExpand={() => {}} />
                <Consent module={m.id} targets={['doc']} instruction="朗读一句" />
                <Proposals m={m} locked={false} close={close} />
              </>
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  return { refreshSaved, close }
}
afterEach(() => vi.restoreAllMocks())
it('reveals private report only on demand and separates trial and tool coverage', async () => {
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) =>
    url.endsWith('report')
      ? {
          plan: { overview: '幕后计划', tools: { 地图: '原图缺失' } },
          rehearsal: { failure: '未找到信' },
          audit: {
            simulation: { checks: 2, untested: 1, risks: [], blockers: [] },
            toolResults: { 地图: false },
          },
          issues: [],
        }
      : { module: 'copy', revision: 5 }
  )
  const { refreshSaved } = mount()
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(/查看主持报告/))
  await screen.findByText('幕后计划')
  fireEvent.click(screen.getByText('工具'))
  expect(screen.queryByText('幕后计划')).toBeNull()
  expect(screen.getByText('未生成')).toBeVisible()
  fireEvent.click(screen.getByText('试跑'))
  expect(screen.getByText('未找到信')).toBeVisible()
  fireEvent.click(screen.getByText('另存备团副本'))
  expect(await screen.findByText('打开备团副本')).toHaveAttribute('href', '/prep?module=copy')
  expect(refreshSaved).toHaveBeenCalledWith(5)
})
it('uses owner intent and keeps proposals separate until applied', async () => {
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) =>
    url.endsWith('/list')
      ? [
          {
            id: 'p',
            mode: 'edit',
            state: 'pending',
            instruction: '修改目标',
            diff: [{ id: 'doc', name: '镇医', before: { goal: '等待' }, after: { goal: '离开' } }],
          },
        ]
      : { revision: 5 }
  )
  const { close } = mount()
  fireEvent.change(screen.getByLabelText('MCP 补充授权'), { target: { value: 'performance' } })
  fireEvent.click(screen.getByText(/按整理要求授权/))
  await screen.findByText(/已授权本次补充/)
  expect(post).toHaveBeenCalledWith('/table/prep-tasks/edits/proposals/authorize', {
    module: 'edition',
    targets: ['doc'],
    instruction: '朗读一句',
    mode: 'performance',
    revision: 4,
  })
  fireEvent.click(screen.getByText('查看 MCP 修改'))
  await screen.findByText('等待')
  expect(screen.getByText('离开')).toBeVisible()
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('确认并保存本次修改'))
  await waitFor(() => expect(close).toHaveBeenCalled())
  expect(post).toHaveBeenCalledWith('/table/prep-tasks/edits/p/apply', { module: 'edition' })
})
