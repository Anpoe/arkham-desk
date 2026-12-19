import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { it, expect } from 'vitest'
import type { Entry, Module } from './store'
import NoteFacts from './NoteFacts'
const first: Entry = { name: '证人', kind: '人物', id: 'one', text: '甲' }
const second: Entry = { name: '书房', kind: '地点', id: 'two', text: '乙' }
function Fixture() {
  const [entry, save] = useState(first)
  const m: Module = { id: 'a', title: '小镇', system: 'dnd', entries: [entry, second] }
  return (
    <>
      <NoteFacts m={m} entry={entry} update={(patch) => save({ ...entry, ...patch })} />
      <NoteFacts m={m} entry={second} />
    </>
  )
}
it('shares one editable fact without copying it onto the related card', () => {
  render(<Fixture />)
  fireEvent.click(screen.getByText(/主持人事实/))
  fireEvent.click(screen.getByText('添加事实'))
  fireEvent.change(screen.getByLabelText('事实内容'), { target: { value: '书在桌上' } })
  fireEvent.change(screen.getByLabelText('共享至条目'), { target: { value: 'two' } })
  expect(screen.getByText('书在桌上', { selector: 'p' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('事实内容'), { target: { value: '书在柜里' } })
  expect(screen.getByText('书在柜里', { selector: 'p' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '取消共享至书房' }))
  expect(screen.queryByText('书在柜里', { selector: 'p' })).toBeNull()
})
