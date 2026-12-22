import { it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ContentEntryDetail from './ContentEntryDetail'

vi.mock('../../api', () => ({ content: { terms: async () => ({ terms: [], types: {} }) } }))
function preview(data: Record<string, unknown>) {
  const fields = Object.fromEntries(
    Object.keys(data)
      .filter((k) => !k.startsWith('_'))
      .map((k) => [k, { type: k === 'description' ? 'textarea' : 'text' }])
  )
  render(<ContentEntryDetail schemaId="dnd-5e-2014" entry={{ data }} typeDefinition={{ fields }} />)
}
it('leads with the introduction and folds progression without leaking grants', () => {
  preview({
    name: '术士',
    description: '出处　手册\n\n等级特性\n1 级 · 施法',
    grants_1: 'internal',
    feature_ids: 'internal',
    grants_all: 'internal',
    progression_1: 'internal',
    _reading: { intro: '天生魔力' },
  })
  expect(screen.getByText('天生魔力')).toBeVisible()
  expect(screen.queryByText('internal')).toBeNull()
  const summary = screen.getByText('等级特性')
  expect(summary.closest('details')).not.toHaveAttribute('open')
  fireEvent.click(summary)
  expect(summary.closest('details')).toHaveTextContent('施法')
})
it('keeps the full trait text available', () => {
  preview({
    name: '精灵',
    trait_ids: 'hidden',
    traits: '重复',
    description: '特质规则',
    _reading: { intro: '种族简介' },
  })
  expect(screen.queryByText(/hidden|重复/)).toBeNull()
  expect(screen.getByText('种族简介')).toBeVisible()
  expect(screen.getByText('种族特质').closest('details')).toHaveTextContent('特质规则')
})
it('keeps grouped variants accessible even if there is no prose', () => {
  preview({ name: '物品组', description: '出处　手册', _reading: { related: '变体甲、变体乙' } })
  expect(screen.getByText('关联条目').closest('details')).toHaveTextContent('变体甲、变体乙')
})

it('lists legacy item group members when the description only has a source', () => {
  preview({ name: '巨人之力腰带', description: '出处　城主指南', _tags: ['DMG', '2014'] })
  expect(screen.getByText('云巨人之力腰带')).toBeVisible()
})
