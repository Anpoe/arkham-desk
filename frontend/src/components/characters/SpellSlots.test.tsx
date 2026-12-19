import { it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LayoutNode } from './LayoutRenderer'
import SpellSlots from './SpellSlots'

it('shows only the rank and boxes until slot editing is enabled', async () => {
  const user = userEvent.setup()
  const slots = [1, 2, 3].map((rank): LayoutNode => ({
    tag: 'div',
    attrs: { class: 'slot' },
    children: [
      { text: 'Rank ' + rank },
      { tag: 'g-pips', attrs: { count: 'slots_' + rank + '_total' } },
      { tag: 'g-field', attrs: { name: 'slots_' + rank + '_total' } },
    ],
  }))
  render(
    <SpellSlots
      editable
      values={{ slots_1_total: 4, slots_2_total: 3, slots_3_total: 0 }}
      nodes={slots}
      render={(nodes) => <output>{JSON.stringify(nodes)}</output>}
    />
  )
  const result = screen.getByText(/Rank 2/)
  expect(result).toHaveTextContent('Rank 2')
  expect(result).toHaveTextContent('g-pips')
  expect(result).not.toHaveTextContent(/Rank 3|g-field|g-value/)
  await user.click(screen.getByRole('button'))
  expect(result).toHaveTextContent('Rank 3')
  expect(result).toHaveTextContent('g-field')
})
