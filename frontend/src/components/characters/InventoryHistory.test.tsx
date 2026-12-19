import { useState } from 'react'
import { it, expect } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { InventoryContext } from './InventoryHistory'
import ContentListField from './ContentListField'

function Inventory({ name, qty }: { name: string; qty: number }) {
  const [data, set] = useState<Record<string, unknown>>({
    [name]: [{ _inline: true, name: 'Sample', _per: { qty, attuned: true } }],
    gp: 10,
  })
  return (
    <InventoryContext.Provider value={{ data, save: (p) => set({ ...data, ...p }) }}>
      <ContentListField
        name={name}
        definition={{
          content_type: name === 'equipment' ? 'item' : 'magic_item',
          allow_freeform: true,
        }}
        value={data[name]}
      />
      <output data-testid="state">{JSON.stringify(data)}</output>
    </InventoryContext.Provider>
  )
}
const state = () => JSON.parse(screen.getByTestId('state').textContent!)
it('archives the full row and restores it without changing currency', () => {
  render(<Inventory name="equipment" qty={1} />)
  const initial = state().equipment
  fireEvent.click(screen.getByLabelText('More actions'))
  fireEvent.click(screen.getByText('标记卖出'))
  expect(state().gp).toBe(10)
  expect(state().equipment).toEqual([])
  fireEvent.click(screen.getByLabelText('装备记录'))
  expect(screen.getByText('已卖出')).toBeVisible()
  fireEvent.click(screen.getByText('恢复'))
  expect(state().equipment).toEqual(initial)
  expect(state()._history_equipment).toEqual([])
})
it('marks part of a stack as used and restores it', () => {
  render(<Inventory name="magic_items" qty={3} />)
  const initial = state().magic_items
  fireEvent.click(screen.getByLabelText('More actions'))
  fireEvent.click(screen.getByText('标记使用'))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByRole('spinbutton'), { target: { value: '2' } })
  fireEvent.click(dialog.getByRole('button', { name: '标记使用' }))
  expect(state().magic_items[0]._per.qty).toBe(1)
  fireEvent.click(screen.getByLabelText('财宝记录'))
  expect(screen.getByText('已使用')).toBeVisible()
  fireEvent.click(screen.getByText('恢复'))
  expect(state().magic_items).toEqual(initial)
})
