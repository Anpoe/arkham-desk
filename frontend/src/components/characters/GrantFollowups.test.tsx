import { fireEvent, render, screen, within } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { content } from '../../api'
import GrantFollowups from './GrantFollowups'
import { GrantContext } from './grantContext'
import { matchesPick } from './spellEligibility'
import { sourceCounts } from './spellOptions'
const schema = 'dnd-5e-2014'
const pick = { hint: '牧师', ranks: [0], count: 2 }
const option = { key: 'blessed', name: '受祝福的勇士', paths: [], picks: [pick] }
const spells = ['5et-cn-d23569ec690ebe20ad538feb', '5et-cn-5f59575af2811f4cfa5f6bc6'].map(
  (entry_id, i) => ({
    name: i ? '火焰箭' : '神导术',
    entry_id,
    data: { level: 0, description: i ? '发射一枚火焰微粒' : '触碰一个自愿生物' },
    content_type: 'spell',
    source: 'PHB',
  })
)
it('marks spells outside the list and asks for an exception only on selection', async () => {
  const mock = vi
    .spyOn(content, 'browse')
    .mockResolvedValue({ entries: spells, total: 2, page: 1, page_size: 50 })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const patch = vi.fn()
  try {
    render(
      <GrantContext.Provider
        value={{
          schema,
          entries: {},
          data: { _automatic_grants: { spell_options: [option] } },
          patch,
        }}
      >
        <GrantFollowups
          spellList={{ fields: { description: { type: 'textarea', label: '描述' } } }}
        />
      </GrantContext.Provider>
    )
    fireEvent.click(screen.getByRole('button'))
    const rows = await screen.findAllByRole('listitem')
    expect(rows[0].querySelector('.grant-warning')).toBeNull()
    expect(rows[1].querySelector('.grant-warning')).toBeTruthy()
    for (const [index, row] of rows.entries()) {
      const preview = within(row).getByRole('button', { expanded: false })
      fireEvent.click(preview)
      expect(await within(row).findByText(spells[index].data.description)).toBeVisible()
      expect(preview).toHaveAttribute('aria-expanded', 'true')
      fireEvent.click(preview)
      expect(within(row).queryByText(spells[index].data.description)).toBeNull()
    }
    expect(confirm).not.toHaveBeenCalled()
    expect(patch).not.toHaveBeenCalled()
    const add = within(rows[1]).getAllByRole('button').at(-1)!
    fireEvent.click(add)
    expect(patch).not.toHaveBeenCalled()
    fireEvent.click(add)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(patch.mock.calls[0][0].spells[0]._per).toMatchObject({
      ability: 'charisma',
      learnedFrom: '受祝福的勇士',
      grantPick: 'blessed:0',
    })
    expect(sourceCounts([option], patch.mock.calls[0][0].spells, () => 3).used).toBe(1)
  } finally {
    mock.mockRestore()
    confirm.mockRestore()
  }
})
it('checks rank and class against the matching edition', () => {
  expect(matchesPick(schema, pick, spells[0].entry_id, { level: 1 })).toBe(false)
  expect(matchesPick('dnd-5e-2024', pick, '5et-cn-4888e3dbb8aa20f229fb7836', { level: 0 })).toBe(
    true
  )
  expect(matchesPick('dnd-5e-2024', pick, spells[0].entry_id, { level: 0 })).toBe(false)
})
it('adds granted equipment once and preserves existing inventory', () => {
  const patch = vi.fn()
  const original = { _inline: true, name: '背包' }
  const view = (equipment: unknown[]) => (
    <GrantContext.Provider value={{ schema, entries: {}, data: { equipment }, patch }}>
      <GrantFollowups sources={['5et-cn-62211df8fd340b994aba3c1b']} />
    </GrantContext.Provider>
  )
  const { rerender } = render(view([original]))
  fireEvent.click(screen.getByRole('button'))
  const equipment = patch.mock.calls[0][0].equipment
  expect(equipment).toEqual([original, { _inline: true, name: '仪式书', _per: { qty: 1 } }])
  rerender(view(equipment))
  expect(screen.getByRole('button')).toBeDisabled()
})

it('keeps spell picks and path selectors out of source fields', () => {
  const data = { _automatic_grants: { spell_options: [{ ...option, paths: ['牧师', '法师'] }] } }
  const { container } = render(
    <GrantContext.Provider value={{ schema, entries: {}, data, patch: vi.fn() }}>
      <GrantFollowups sources={['blessed']} />
    </GrantContext.Provider>
  )
  expect(container).toBeEmptyDOMElement()
})

it('hides completed spell prompts and restores them when a slot reopens', () => {
  const view = (count: number) => {
    const data = {
      _automatic_grants: { spell_options: [option] },
      spells: spells.slice(0, count).map((spell) => ({
        _ref: spell.entry_id,
        _per: { learnedFrom: option.name, grantPick: 'blessed:0' },
      })),
    }
    return (
      <GrantContext.Provider value={{ schema, entries: {}, data, patch: vi.fn() }}>
        <GrantFollowups spellList={{}} />
      </GrantContext.Provider>
    )
  }
  const { container, rerender } = render(view(1))
  expect(screen.getByRole('button')).toHaveTextContent('1 / 2')
  rerender(view(2))
  expect(container).toBeEmptyDOMElement()
  rerender(view(1))
  expect(screen.getByRole('button')).toHaveTextContent('1 / 2')
})
