import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { it, expect, vi } from 'vitest'
import { useState } from 'react'
import DisclosureEditor from './DisclosureEditor'
import Game from './PlayGame'
import { readRoll } from './CheckResult'
import { fork } from './playHelpers'
import { throwDice } from './tableDice'
import SourceReader from './SourceReader'
import PrepMeter from './PrepMeter'
import type { Session } from './store'

it('preserves free text and extra arrows when changing only one rule', () => {
  const old = '旧笔记\n[直接]询问→来访者→车站'
  function Editor() {
    const [value, set] = useState(old)
    return <DisclosureEditor system="coc" value={value} change={set} />
  }
  render(<Editor />)
  fireEvent.change(screen.getByLabelText('检定等级 2'), { target: { value: '困难成功' } })
  fireEvent.click(screen.getByText('原文编辑'))
  expect(screen.getByLabelText('披露条件')).toHaveValue(old.replace('直接', '困难成功'))
})

it('keeps private connections and pins out of earlier branches and hidden entries off the board', () => {
  const room = { id: 'room', kind: '地点', name: '203房', text: '钥匙' }
  const hidden = { ...room, id: 'secret', name: '密室', secret: true }
  const s: Session = {
    id: 'x',
    mode: 'assist',
    moduleId: 'm',
    title: '调查',
    turns: [],
    state: {
      known: [room, hidden],
      actors: [{ id: 'a', name: '甲', items: [], stats: {} }],
      scene: '',
      time: '',
      goals: [],
    },
    investigation: {
      pins: ['room'],
      edges: [{ from: 'room', to: 'secret', label: '密道', note: '猜测' }],
    },
  }
  const branch = fork(s, 0, s.state)
  expect(branch.investigation).toBeUndefined()
  expect(branch.parentId).toBe('x')
  render(
    <MemoryRouter>
      <Game
        m={{ id: 'm', title: '调查', system: 'coc', entries: [hidden] }}
        s={s}
        save={vi.fn()}
        start={vi.fn()}
      />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByText('线索关联与推测'))
  expect(screen.getByLabelText('移动203房')).toBeTruthy()
  expect(screen.queryByLabelText('移动密室')).toBeNull()
  expect(screen.queryByText('密道')).toBeNull()
})

it('highlights search terms in page text and avoids guessing among duplicate names', () => {
  const entry = { id: 'a', kind: '地点', name: '公寓', text: '' }
  const inspect = vi.fn()
  render(
    <SourceReader
      text={'【第1页】公寓\n【第3页】公寓的钥匙'}
      entries={[entry, { ...entry, id: 'b' }]}
      inspect={inspect}
    />
  )
  fireEvent.change(screen.getByLabelText('搜索全文'), { target: { value: '钥匙' } })
  expect(screen.getByText('钥匙').tagName).toBe('MARK')
  expect(screen.queryByLabelText('编辑公寓')).toBeNull()
  expect(screen.getByLabelText('章节与页码')).toHaveTextContent('第 3 页')
})

it('distinguishes a running batch from completed batches', () => {
  render(<PrepMeter label="第 2 步 · 综合提取 3/8 · 公寓" />)
  expect(screen.getByRole('progressbar')).toHaveAttribute('value', '2')
  expect(screen.getByText('提取')).toHaveAttribute('aria-current', 'step')
})

it('reads generated rolls and old chat rolls without recomputing outcomes', () => {
  const sample = () => 0
  expect(readRoll(throwDice([6, 6], '自由投掷', 50, 1, 0, 1, sample).text)).toMatchObject({
    score: '3',
  })
  expect(readRoll(throwDice([], '技能检定', 50, 0, 1, 2, sample).text)).toMatchObject({
    edge: '奖励1',
    score: '100',
    outcome: '大失败',
  })
  expect(readRoll(throwDice([], '攻击', 12, 1, -1, 1, sample).text)).toMatchObject({
    edge: '劣势',
    goal: 'AC',
    outcome: '自动未命中',
  })
  expect(readRoll('张三 · 侦查  D100 35 / 40 · 成功')).toMatchObject({ score: '35', limit: '40' })
  expect(readRoll('d6  ·  4 = 4')).toMatchObject({ score: '4' })
  expect(readRoll('获得 钥匙')).toBeUndefined()
})
