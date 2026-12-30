import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import api from '../api/client'
import RollTablesView from './RollTablesView'
import { CampaignTables } from './table/CampaignTables'
import { examples } from './table/TableArtwork'
import type { Source } from '../components/campaigns/stageModel'
import { getPrepKinds } from './table/prepTemplates'

afterEach(() => vi.restoreAllMocks())
const outcome = {
  result: '遭遇 3 名强盗',
  span: '76–90',
  rolls: [{ formula: 'D100', total: 83, values: [83] }],
  note: '',
}
it('filters the catalog and previews the original formula without a campaign', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ tables: [], history: [] })
  const post = vi.spyOn(api, 'post').mockResolvedValue(outcome)
  render(<RollTablesView />)
  await screen.findByText('在林中过夜时，主持暗掷一次。')
  fireEvent.click(screen.getByText('试抽'))
  await screen.findByText(outcome.result)
  expect(post.mock.calls[0][1]).not.toHaveProperty('campaign')
  fireEvent.click(screen.getByText('环境'))
  expect(screen.queryByText('夜间遭遇')).toBeNull()
  expect(screen.getByText('每天出发前，决定旅途中的天气。')).toBeVisible()
  for (const system of ['dnd', 'coc'] as const) expect(getPrepKinds(system)).toContain('随机表')
})
it('keeps linked scene draws private and separate from browsing history', async () => {
  const mod: Source = {
    id: 'm',
    title: '森林',
    system: 'coc',
    entries: [
      { id: 's', kind: '场景', text: '', name: '林地', links: [{ to: 'b', label: '提及' }] },
      { id: 'a', kind: '随机表', text: examples[1].text, name: '天气' },
      { id: 'b', kind: '随机表', text: examples[0].text, name: '夜巡' },
    ],
  }
  vi.spyOn(api, 'get').mockResolvedValue({ tables: [], history: [] })
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ...outcome, source: '森林', name: '夜巡' })
  render(
    <CampaignTables
      campaign="c1"
      modules={[mod]}
      scene={{ key: 's', entry: mod.entries[0], index: 1, module: mod }}
    />
  )
  const opener = screen.getByRole('button')
  opener.focus()
  fireEvent.click(opener)
  const dialog = within(screen.getByRole('dialog'))
  const first = dialog.getAllByRole('button', { name: /暗掷/ })[0]
  expect(first).toHaveTextContent('夜巡')
  fireEvent.click(first)
  await dialog.findByText(outcome.result)
  expect(post.mock.calls[0][1]).toMatchObject({ campaign: 'c1', name: '夜巡' })
  fireEvent.click(dialog.getByText('历史'))
  expect(post).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(opener).toHaveFocus())
})
