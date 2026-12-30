import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import CharacterAdventureLog from './CharacterAdventureLog'
import { adventureSheetSections, readAdventureLog, type AdventureLog } from './adventureLog'

function Harness({ readOnly = false }: { readOnly?: boolean }) {
  const [log, setLog] = useState<AdventureLog>({
    version: 1,
    loot: '**Gold:** 30 GP',
    adventures: [],
  })
  return (
    <MemoryRouter>
      <CharacterAdventureLog value={log} onChange={setLog} readOnly={readOnly} />
    </MemoryRouter>
  )
}

describe('character adventure journal', () => {
  it('starts on Cancel and removes the reviewed adventure only once', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const value = { adventures: [{ id: 'a', number: 1, title: '', entries: [] }] }
    render(
      <MemoryRouter>
        <CharacterAdventureLog value={value} readOnly={false} onChange={onChange} />
      </MemoryRouter>
    )
    await user.click(screen.getByText('Adventure 1'))
    const trigger = screen.getByRole('button', { name: 'More actions for Adventure 1' })
    const remove = async () => {
      await user.click(trigger)
      await user.click(screen.getByRole('button', { name: 'Delete Adventure 1' }))
    }
    await remove()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
    expect(onChange).not.toHaveBeenCalled()
    await remove()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].adventures).toEqual([])
  })
  it('links just one adventure to a campaign chosen from the menu', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const adventures = [
      { id: 'a', number: 1, title: '', entries: [] },
      { id: 'b', number: 2, title: '', entries: [] },
    ]
    render(
      <MemoryRouter>
        <CharacterAdventureLog
          campaignNames={{ one: 'Table One', two: 'Table Two' }}
          campaignId="one"
          value={{ adventures }}
          onChange={onChange}
          readOnly={false}
        />
      </MemoryRouter>
    )
    await user.click(screen.getByText('Adventure 1'))
    await user.click(screen.getByRole('button', { name: 'More actions for Adventure 1' }))
    await user.click(screen.getByRole('button', { name: '链接战役' }))
    await user.selectOptions(screen.getByRole('combobox', { name: '链接战役' }), 'two')
    expect(onChange.mock.calls[0][0].adventures).toEqual([
      { ...adventures[0], campaign_id: 'two' },
      adventures[1],
    ])
  })

  it('only shows entry actions for the selected adventure until Done', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const adventures = [1, 2].map((number) => ({
      id: String(number),
      number,
      title: '',
      entries: ['A', 'B'].map((id) => ({ id, title: id + number, body: 'Note' })),
    }))
    render(
      <MemoryRouter>
        <CharacterAdventureLog value={{ adventures }} readOnly={false} onChange={onChange} />
      </MemoryRouter>
    )
    await user.click(screen.getByText('Adventure 1'))
    await user.click(screen.getByText('Adventure 2'))
    const more = screen.getByRole('button', { name: 'More actions for Adventure 1' })
    await user.click(more)
    await user.keyboard('{Escape}')
    expect(screen.queryByText('Edit entries')).toBeNull()
    await user.click(more)
    await user.click(screen.getByRole('button', { name: 'Edit entries' }))
    expect(screen.getByRole('button', { name: 'Edit A1' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Delete B1' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Edit A2' })).toBeNull()
    const handles = screen.getAllByRole('button', { name: /Reorder entry/ })
    expect(handles).toHaveLength(2)
    handles[0].focus()
    await user.keyboard('{ArrowDown}')
    expect(onChange.mock.calls[0][0].adventures[0].entries).toEqual(
      [...adventures[0].entries].reverse()
    )
    expect(onChange.mock.calls[0][0].adventures[1]).toEqual(adventures[1])
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('button', { name: 'Delete B1' })).toBeNull()
    expect(screen.getAllByText('Note')).toHaveLength(4)
  })

  it('puts multiple unnumbered adventures first and shows only their titles', async () => {
    const user = userEvent.setup()
    const { container } = render(<Harness />)
    for (const title of ['First', 'Prologue', 'Intro']) {
      await user.click(screen.getByRole('button', { name: 'New adventure' }))
      if (title !== 'First') await user.clear(screen.getByLabelText('Adventure number'))
      await user.type(screen.getByLabelText('Title'), title)
      await user.click(screen.getByRole('button', { name: 'Save' }))
    }
    const titles = () =>
      Array.from(container.querySelectorAll('.adventure-session-title'), (n) => n.textContent)
    expect(titles()).toEqual(['Prologue', 'Intro', 'Adventure 1 · First'])
    await user.click(screen.getByRole('button', { name: 'More actions for Adventure 1' }))
    await user.click(screen.getByRole('button', { name: 'Edit Adventure 1' }))
    await user.clear(screen.getByLabelText('Adventure number'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(titles()).toEqual(['First', 'Prologue', 'Intro'])
  })

  it('orders adventures numerically after adding and renumbering them', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const saveNumber = async (number: string) => {
      const input = screen.getByLabelText('Adventure number')
      await user.clear(input)
      await user.type(input, number)
      await user.click(screen.getByRole('button', { name: 'Save' }))
    }
    const titles = () => screen.getAllByText(/^Adventure [0-9]+$/).map((node) => node.textContent)
    for (const number of ['10', '2', '1']) {
      await user.click(screen.getByRole('button', { name: 'New adventure' }))
      await saveNumber(number)
    }
    expect(titles()).toEqual(['Adventure 1', 'Adventure 2', 'Adventure 10'])
    await user.click(screen.getByRole('button', { name: 'More actions for Adventure 1' }))
    await user.click(screen.getByRole('button', { name: 'Edit Adventure 1' }))
    await saveNumber('12')
    expect(titles()).toEqual(['Adventure 2', 'Adventure 10', 'Adventure 12'])
  })

  it('creates a numbered adventure, adds Markdown entries, previews by default, and cancels edits', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New adventure' }))
    await user.clear(screen.getByLabelText('Adventure number'))
    await user.type(screen.getByLabelText('Adventure number'), '3')
    await user.type(screen.getByLabelText('Title'), 'Lost temple')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Adventure 3 · Lost temple')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add entry' }))
    expect(screen.queryByLabelText('Entry title')).toBeNull()
    expect(screen.getByRole('dialog')).toBeVisible()
    await user.type(
      screen.getByLabelText('Markdown, using the campaign notes format'),
      '**Found** a silver key\n\n- 10 GP'
    )
    await user.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByText('Found').tagName).toBe('STRONG')
    await user.click(screen.getByRole('button', { name: 'Edit Markdown' }))
    expect(screen.getByLabelText('Markdown, using the campaign notes format')).toHaveValue(
      '**Found** a silver key\n\n- 10 GP'
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Found').tagName).toBe('STRONG')
    expect(screen.getByRole('listitem')).toHaveTextContent('10 GP')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit Record' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /More actions for/ }))
    await user.click(screen.getByRole('button', { name: 'Edit entries' }))
    await user.click(screen.getByRole('button', { name: 'Edit Record' }))
    await user.type(
      screen.getByLabelText('Markdown, using the campaign notes format'),
      'discard this'
    )
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(/discard this/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Edit Record' }))
    expect(screen.getByLabelText('Markdown, using the campaign notes format')).toHaveValue(
      '**Found** a silver key\n\n- 10 GP'
    )
  })

  it('saves a new adventure and entry over HTTP without randomUUID', async () => {
    const user = userEvent.setup()
    const getRandomValues = crypto.getRandomValues.bind(crypto)
    vi.stubGlobal('crypto', { getRandomValues })
    try {
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'New adventure' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await user.click(screen.getByRole('button', { name: 'Add entry' }))
      await user.type(screen.getByLabelText('Markdown, using the campaign notes format'), 'Key')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(screen.getByText('Key')).toBeVisible()
      expect(screen.getByRole('article').querySelector('h3')).toBeNull()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the draft when shrinking and expanding the editor', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'New adventure' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(screen.getByRole('button', { name: 'Add entry' }))
    await user.type(screen.getByRole('textbox'), 'Notes')
    await user.click(screen.getByRole('button', { name: 'Shrink editor' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Expand editor' }))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Notes')
  })

  it('does not offer edits or writes when the character is read only', () => {
    render(<Harness readOnly />)
    expect(screen.getByText('No adventures recorded yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('moves existing currency and treasure controls without changing values, formulas or other fields', () => {
    const original = {
      fields: {
        gp: { type: 'number', label: 'GP' },
        treasure: { type: 'textarea', label: 'Treasure' },
        sp: { type: 'number', label: 'Sorcery Points' },
        hp: { type: 'number', label: 'HP' },
      },
      layout: [
        { title: 'Vitals', fields: ['hp', 'sp'] },
        { title: 'Treasure', fields: ['gp', 'treasure'] },
      ],
      layout_ast: [
        {
          tag: 'section',
          children: [
            { tag: 'h3', children: [{ text: 'Treasure' }] },
            { tag: 'g-field', attrs: { name: 'treasure' } },
          ],
        },
        { tag: 'g-field', attrs: { name: 'hp' } },
      ],
      computed: { amount: { formula: 'gp * 10' } },
    }
    const copy = structuredClone(original),
      parts = adventureSheetSections(original)
    expect(parts.sheet?.layout).toEqual([{ title: 'Vitals', fields: ['hp', 'sp'] }])
    expect(parts.sheet?.layout_ast).toEqual([{ tag: 'g-field', attrs: { name: 'hp' } }])
    expect(parts.wealth?.layout).toEqual([{ fields: ['gp', 'treasure'] }])
    expect(parts.wealth?.computed).toEqual(original.computed)
    expect(original).toEqual(copy)
    expect(readAdventureLog(null).adventures).toEqual([])
  })

  it('relocates the original equipment and treasure boxes including their associated fields', () => {
    const equipment = {
      tag: 'section',
      attrs: { class: 'box' },
      children: [
        {
          tag: 'div',
          attrs: { class: 'equipment' },
          children: [
            {
              tag: 'div',
              attrs: { class: 'coins' },
              children: [{ tag: 'g-field', attrs: { name: 'gp', label: '', variant: 'compact' } }],
            },
            { tag: 'g-field', attrs: { name: 'equipment', label: '' } },
            { tag: 'g-value', attrs: { name: 'carried_weight' } },
          ],
        },
        { tag: 'h3', attrs: { class: 'box-caption' }, children: [{ text: '装备' }] },
      ],
    }
    const treasure = {
      tag: 'section',
      attrs: { class: 'box' },
      children: [
        { tag: 'g-field', attrs: { name: 'magic_items', label: '' } },
        { tag: 'g-value', attrs: { name: 'attuned_count' } },
        { tag: 'g-field', attrs: { name: 'treasure', label: '' } },
        { tag: 'h3', attrs: { class: 'box-caption' }, children: [{ text: '财宝' }] },
      ],
    }
    const original = {
      fields: {
        hp: { type: 'number', label: 'HP' },
        gp: { type: 'number', label: '金币' },
        equipment: { type: 'content_list', label: '装备' },
        magic_items: { type: 'content_list', label: '魔法物品' },
        treasure: { type: 'textarea', label: '财宝' },
      },
      computed: { carried_weight: { formula: '1' }, attuned_count: { formula: '2' } },
      layout_ast: [
        {
          tag: 'div',
          attrs: { class: 'sheet-2014' },
          children: [
            {
              tag: 'g-tabs',
              children: [
                {
                  tag: 'g-tab',
                  attrs: { title: '性格' },
                  children: [{ tag: 'g-field', attrs: { name: 'hp' } }, equipment],
                },
                { tag: 'g-tab', attrs: { title: '详情' }, children: [treasure] },
              ],
            },
          ],
        },
      ],
    }
    const before = structuredClone(original)
    const parts = adventureSheetSections(original)
    const remaining = JSON.stringify(parts.sheet?.layout_ast)
    for (const key of [
      'gp',
      'equipment',
      'magic_items',
      'treasure',
      'carried_weight',
      'attuned_count',
    ]) {
      expect(remaining).not.toContain(`"name":"${key}"`)
    }
    expect(remaining).not.toContain('财宝')
    expect(remaining).not.toContain('装备')
    expect(remaining).toContain('"name":"hp"')
    expect(parts.wealth?.layout_ast).toEqual([
      { tag: 'div', attrs: { class: 'sheet-2014' }, children: [equipment, treasure] },
    ])
    expect(parts.wealth?.fields).toEqual(original.fields)
    expect(parts.wealth?.computed).toEqual(original.computed)
    expect(original).toEqual(before)
  })

  it('rejects duplicate adventure numbers while preserving the first adventure', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'New adventure' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(screen.getByRole('button', { name: 'New adventure' }))
    await user.clear(screen.getByLabelText('Adventure number'))
    await user.type(screen.getByLabelText('Adventure number'), '1')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('already exists')
    expect(
      within(screen.getByRole('region', { name: 'Adventure log' })).getAllByText('Adventure 1')
    ).toHaveLength(1)
  })
})

it.each(['dnd-5e-2014', 'dnd-5e-2024'])(
  'places the existing mount after phone coins only for %s',
  (id) => {
    const coins = {
      tag: 'div',
      attrs: { class: 'coins' },
      children: [{ tag: 'g-field', attrs: { name: 'gp' } }],
    }
    const gear = { tag: 'g-field', attrs: { name: 'equipment' } }
    const layout = [coins, gear]
    const { wealth } = adventureSheetSections({
      id,
      fields: {
        mount: { type: 'text', label: '坐骑' },
        gp: { type: 'number', label: '金币' },
        equipment: { type: 'content_list' },
      },
      mobile_layout_ast: layout,
      layout_ast: layout,
    })
    expect(wealth?.mobile_layout_ast).toEqual([
      coins,
      expect.objectContaining({ children: [{ tag: 'g-field', attrs: { name: 'mount' } }] }),
      gear,
    ])
    expect(wealth?.layout_ast).toEqual([coins, gear])
  }
)
