import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import Advancement, { ExperienceProgress, levelFor, thresholds } from './Advancement'

it('uses cumulative XP through level 20', () => {
  thresholds.forEach((xp, index) => {
    expect(levelFor(xp)).toBe(index + 1)
    if (index) expect(levelFor(xp - 1)).toBe(index)
  })
  expect(levelFor(400000)).toBe(20)
})

it('starts at the current level, updates across levels and retains XP in milestone mode', () => {
  const applyPatch = vi.fn()
  const { rerender } = render(<Advancement data={{ level: 3 }} applyPatch={applyPatch} />)
  const mode = screen.getByRole('combobox')
  fireEvent.change(mode, { target: { value: 'xp' } })
  expect(applyPatch).toHaveBeenCalledWith({ _advancement: 'xp', level: 3, xp: 900 })
  rerender(<Advancement data={applyPatch.mock.calls[0][0]} applyPatch={applyPatch} />)
  expect(screen.queryByRole('spinbutton')).toBeNull()
  const commit = vi.fn()
  render(<ExperienceProgress xp={900} onCommit={commit} />)
  fireEvent.blur(screen.getByRole('spinbutton'), { target: { value: '6500' } })
  expect(commit).toHaveBeenCalledWith(6500)
  fireEvent.change(mode, { target: { value: 'milestone' } })
  expect(applyPatch).toHaveBeenLastCalledWith({ _advancement: 'milestone' })
})
