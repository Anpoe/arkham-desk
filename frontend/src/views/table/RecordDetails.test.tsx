import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RecordProfile, ActorResult, ClueResult, StatusLines, Theory } from './records'
import { SourceButton } from './PrepReferences'
import type { Entry, State } from './store'

const entry: Entry = {
  id: 'room',
  name: '203房',
  kind: '地点',
  page: 5,
  disclosure: '[直接]进入房间→看到窗帘\r\n[困难成功]检查窗帘→发现钥匙→交给房东\n无格式备注',
  text: '公寓二楼。\n【扮演参考】轻声交谈。\n【第7页】卧室。',
}
const actor = { id: 'a', name: '里昂', stats: { HP: 10 }, items: ['钥匙'] }

it('separates rules and page headings without discarding legacy text or additional arrows', () => {
  render(<RecordProfile entry={entry} />)
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  for (const label of [
    '直接',
    '进入房间',
    '困难成功',
    '发现钥匙→交给房东',
    '无格式备注',
    '扮演参考',
    '第 7 页',
    '卧室。',
  ]) {
    expect(screen.getByText(label)).toBeVisible()
  }
})

it('opens entries from the same source page without offering a link to the current entry', async () => {
  const friend = { id: 'b', name: '房东', kind: '人物', text: '', page: 5 }
  const inspect = vi.fn()
  render(
    <SourceButton
      entry={entry}
      inspect={inspect}
      m={{
        id: 'm',
        system: 'coc',
        title: '公寓',
        entries: [entry, friend, { ...friend, id: 'c', name: '租客', page: 6 }],
      }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: /查看原文/ }))
  expect(screen.queryByRole('button', { name: '203房' })).toBeNull()
  expect(screen.queryByText('租客')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '房东' }))
  await waitFor(() => expect(inspect).toHaveBeenCalledWith(friend))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('only shows matching records and keeps keeper-only details out of the game', () => {
  const row = {
    kind: '地点',
    time: '早晨',
    stage: '获得证据',
    turn: 2,
    method: '调查',
    holders: ['a'],
    evidence: ['钥匙'],
    text: '隐藏',
  }
  const state: State = {
    actors: [actor],
    scene: '',
    time: '',
    known: [],
    goals: [],
    discoveries: { '203房': [row, { ...row, kind: '人物', time: '深夜' }] },
  }
  render(<ClueResult entry={entry} state={state} />)
  for (const label of ['里昂', '早晨', '获得证据', '第 2 轮', '钥匙'])
    expect(screen.getByText(label)).toBeVisible()
  expect(screen.queryByText(/深夜|隐藏|检查窗帘/)).toBeNull()
})

it('keeps owner context on item hits and separates notes from status deltas', () => {
  render(
    <>
      <ActorResult actor={actor} match={(s) => s.includes('钥匙')} />
      <Theory entries={[entry]} text={'203房 ↔ 房东\n查找记录'} />
      <StatusLines render={(v) => v} text={'甲 · HP 12 → 10\n移除 怀表\n普通文字'} />
    </>
  )
  for (const label of [
    '里昂',
    '钥匙',
    '203房',
    '房东',
    '查找记录',
    '-2',
    '移除',
    '怀表',
    '普通文字',
  ]) {
    expect(screen.getByText(label)).toBeVisible()
  }
})
