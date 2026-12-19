import { it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { useState } from 'react'
import i18n from '../../i18n'
import ContentListField from './ContentListField'
import type { ContentRefValue } from './ContentBrowser'
import { customType } from './CustomEntry'
vi.mock('../../api', () => ({
  content: {
    terms: async () => ({
      terms: [['油腻术', 'spell', 'a']],
      types: { spell: { fields: { description: { type: 'textarea' } } } },
    }),
  },
}))
afterEach(async () => {
  await i18n.changeLanguage('en-US')
})
const fields = {
  name: { type: 'text', label: '姓名' },
  item_type: { type: 'text', label: '类型' },
  rarity: { type: 'text', label: '稀有度' },
  description: { type: 'textarea', label: '描述' },
  source_book: { type: 'text', label: '来源书籍' },
}
function Sheet({ catalog = false, save = vi.fn() }) {
  const [rows, setRows] = useState<ContentRefValue[]>(
    catalog ? [{ _ref: 'p', _per: { qty: 3, attuned: true } }] : []
  )
  return (
    <ContentListField
      schemaId="dnd-5e-2014"
      name="magic_items"
      definition={{
        content_type: 'magic_item',
        allow_freeform: true,
        display_columns: ['item_type', 'rarity'],
      }}
      value={rows}
      entries={{
        p: { name: '卷轴', description: '施展油腻术。\n出处　手册', source_book: '手册' },
      }}
      typeDefinition={{ fields }}
      onChange={(v) => {
        setRows(v)
        save(v)
      }}
    />
  )
}
it('chooses treasure fields and reads linked custom prose without a book', async () => {
  await i18n.changeLanguage('zh-CN')
  render(<Sheet />)
  fireEvent.click(screen.getByText('添加自定义'))
  expect(screen.queryByText('来源书籍')).toBeNull()
  for (const [label, value] of [
    ['名称', '魔法卷轴'],
    ['类型', '卷轴'],
    ['稀有度', '稀有'],
    ['描述', '施展油腻术。'],
  ]) {
    const field = screen.getByLabelText(label)
    if (['类型', '稀有度'].includes(label)) expect(field.tagName).toBe('SELECT')
    fireEvent.change(field, { target: { value } })
  }
  fireEvent.click(screen.getByText(i18n.t('common.done')))
  expect(await screen.findByRole('button', { name: '油腻术' })).toBeVisible()
  expect(screen.getByText('稀有')).toBeVisible()
  expect(screen.queryByText('出处')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
})
it('keeps quantity and attunement when editing a catalog copy', () => {
  const save = vi.fn()
  render(<Sheet catalog save={save} />)
  fireEvent.click(screen.getByLabelText('More actions'))
  fireEvent.click(screen.getByText('Edit'))
  expect(screen.getByLabelText('描述')).toHaveValue('施展油腻术。')
  fireEvent.click(screen.getByText('Save'))
  expect(save).toHaveBeenCalledWith([
    {
      _inline: true,
      _customOf: 'p',
      name: '卷轴',
      description: '施展油腻术。',
      _per: { qty: 3, attuned: true },
    },
  ])
})
it('hides machine fields while leaving their values intact', () => {
  const type = {
    fields: {
      ...fields,
      grants_3: {},
      progression_3: {},
      feature_ids: {},
      hit_die: { type: 'number' },
    },
  }
  expect(Object.keys(customType(type, 'class').fields)).toEqual([
    'name',
    'item_type',
    'rarity',
    'description',
    'hit_die',
  ])
  expect(type.fields.grants_3).toBeDefined()
})
