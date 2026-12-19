import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import TeamCard from './TeamCard'

const stats = { HP: 6, HP上限: 12, 力量: 60, 聆听: 25, 侦查: 75 }
const actor = { id: 'a', name: '里昂', stats, items: ['火柴 × 3'] }
const props = { busy: false, onEdit: vi.fn(), onSearch: vi.fn() }

it('uses the card limit and separates attributes from skills ordered by score', async () => {
  const user = userEvent.setup()
  const link = { ...actor, sections: {} }
  const { container } = render(<TeamCard actor={{ ...actor, link }} {...props} />)
  expect(container.querySelector('.team-track i')).toHaveStyle({ width: '50%' })
  const toggle = screen.getByRole('button', { name: /属性与技能/ })
  const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(panel).toHaveAttribute('inert')
  await user.click(toggle)
  expect(panel).not.toHaveAttribute('inert')
  expect(Array.from(panel.querySelectorAll('dt'), (e) => e.textContent)).toEqual([
    'HP上限',
    '力量',
    '侦查',
    '聆听',
  ])
  await user.keyboard('{Enter}')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(panel).toHaveAttribute('inert')
})

it('keeps inventory lookup intact and handles an empty backpack without a linked sheet', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<TeamCard actor={actor} {...props} />)
  expect(screen.queryByText('属性与技能')).toBeNull()
  await user.click(screen.getByRole('button', { name: /背包/ }))
  await user.click(screen.getByRole('button', { name: '火柴 × 3' }))
  expect(props.onSearch).toHaveBeenCalledWith('火柴 × 3')
  rerender(<TeamCard actor={{ ...actor, items: [] }} {...props} />)
  expect(screen.getByText('背包为空')).toBeVisible()
})
