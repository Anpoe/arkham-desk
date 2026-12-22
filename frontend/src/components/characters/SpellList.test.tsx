import { CombatFocus } from './CombatFocus'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import FieldRenderer from './FieldRenderer'
import { SheetFormulaContext } from './sheetFormulaContext'
import { SpellPathChange } from './spellOptions'
import lists from './spellLists.json'

const resolve = vi.hoisted(() => vi.fn())
vi.mock('../../api', () => ({ content: { resolve, terms: async () => ({ terms: [] }) } }))
const cleric = lists['dnd-5e-2014']['牧师']
const one = cleric[1][0]
const two = cleric[2][0]
const definition = {
  type: 'content_list',
  content_type: 'spell',
  display_columns: ['level'],
  per_entry_fields: {
    ability: { type: 'select', label: 'Ability' },
    prepared: { type: 'checkbox', label: 'Prepared' },
  },
}
const entries = { light: { name: 'Light', level: 0 }, shield: { name: 'Shield', level: 1 } }
const known = [{ _ref: 'light' }, { _ref: 'shield', _per: { ability: 'wisdom' } }]

function spellPage(name: string, level: number, onChange = vi.fn(), readOnly = false) {
  return (
    <SheetFormulaContext.Provider value={{ klass: { _ref: 'class' }, level }}>
      <FieldRenderer
        name="spells"
        schemaId="dnd-5e-2014"
        definition={definition}
        entries={{ ...entries, class: { name } }}
        value={known}
        onChange={onChange}
        readOnly={readOnly}
      />
    </SheetFormulaContext.Provider>
  )
}
beforeEach(() => {
  resolve.mockReset()
  resolve.mockImplementation(async (_schema, ids: string[]) => ({
    entries: Object.fromEntries(
      ids
        .filter((id) => id === one || id === two)
        .map((id) => [
          id,
          {
            source: 'test',
            data: { name: id === one ? 'Bless' : 'Aid', level: id === one ? 1 : 2 },
          },
        ])
    ),
  }))
})

describe('spell list', () => {
  it('filters known spells without offering preparation to sorcerers', async () => {
    const user = userEvent.setup()
    render(spellPage('术士', 3))
    expect(screen.queryByText('Ability')).toBeNull()
    expect(screen.queryByText(/Prepared/)).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    await user.click(screen.getByText('Cantrips'))
    expect(screen.queryByText('Shield')).toBeNull()
    expect(screen.getByText('Light')).toBeVisible()
    await user.click(screen.getByText('Level 1'))
    expect(screen.getByText('Shield')).toBeVisible()
    expect(screen.queryByText('Light')).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
  })
  it('displays unlocked cleric spells without saving the catalog', async () => {
    const user = userEvent.setup()
    const change = vi.fn()
    const view = render(spellPage('牧师', 1, change))
    await screen.findByText('Bless')
    expect(screen.queryByText('Aid')).toBeNull()
    expect(change).not.toHaveBeenCalled()
    view.rerender(spellPage('牧师', 3, change))
    await screen.findByText('Aid')
    await user.click(screen.getByText('Level 2'))
    await user.click(screen.getByRole('checkbox'))
    expect(change).toHaveBeenCalledWith([
      ...known,
      { _ref: two, _source: 'test', _per: { prepared: true } },
    ])
    view.rerender(spellPage('术士', 3, change))
    expect(screen.queryByText('Aid')).toBeNull()
  })
  it('keeps wizard spellbooks manual and excludes cantrips from preparation', () => {
    render(spellPage('法师', 3))
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    expect(resolve).not.toHaveBeenCalled()
  })
  it('leaves read-only spells inspectable', async () => {
    render(spellPage('牧师', 1, vi.fn(), true))
    await screen.findByText('Bless')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})

it('changes the learning source without cloning the spell or losing per-spell settings', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const renderSpell = (value: unknown[]) => (
    <FieldRenderer
      name="spells"
      schemaId="dnd-5e-2014"
      definition={{ ...definition, allow_freeform: true }}
      contentTypes={{ spell: { fields: { components: { type: 'text', label: 'Components' } } } }}
      entries={{ shield: { name: 'Shield', level: 1, components: 'V, S' } }}
      value={value}
      onChange={change}
    />
  )
  const view = render(
    renderSpell([{ _ref: 'shield', _per: { ability: 'wisdom', grantedBy: 'Psionic Spells' } }])
  )
  await user.click(screen.getByRole('button', { name: 'More actions' }))
  await user.click(screen.getByRole('button', { name: 'Source' }))
  await user.selectOptions(screen.getByRole('combobox', { name: 'Source' }), 'Feat')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  const next = change.mock.calls[0][0]
  expect(next).toEqual([
    {
      _ref: 'shield',
      _per: { ability: 'wisdom', grantedBy: 'Psionic Spells', learnedFrom: 'Feat' },
    },
  ])
  view.rerender(renderSpell(next))
  expect(screen.getByText('V, S').parentElement?.nextElementSibling).toHaveTextContent('SourceFeat')
})

it('selects one concentration spell across ranks and keeps the feature source', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const page = (value: import('./ContentBrowser').ContentRefValue[]) => (
    <>
      <CombatFocus
        schema="dnd-5e-2014"
        sheet={{}}
        source={{ cloud: { name: 'Cloud', level: 2, concentration: true }, shield: entries.shield }}
        saved={value}
        change={(_, rows) => change(rows)}
      />
      <FieldRenderer
        name="spells"
        schemaId="dnd-5e-2014"
        definition={definition}
        contentTypes={{
          spell: { fields: { concentration: { type: 'checkbox', label: 'Concentration' } } },
        }}
        entries={{
          cloud: { name: 'Cloud', level: 2, concentration: true },
          shield: entries.shield,
        }}
        value={value}
        onChange={change}
      />
    </>
  )
  const view = render(
    page([
      { _ref: 'cloud', _per: { grantedBy: 'Psionic Spells' } },
      { _ref: 'shield' },
      { _inline: true, name: 'Light Beam', level: 1, concentration: true },
    ])
  )
  const focus = screen.getByRole('combobox', { name: 'Concentration' })
  expect([...focus.querySelectorAll('option')].map((n) => n.textContent)).toEqual([
    'None',
    'Light Beam',
    'Cloud',
  ])
  await user.selectOptions(focus, 'Cloud')
  view.rerender(page(change.mock.calls[0][0]))
  await user.click(screen.getAllByText('Cloud').find((n) => n.tagName !== 'OPTION')!)
  expect(screen.getByText('Psionic Spells')).toBeVisible()
  expect(screen.getByText('Concentrating')).toBeVisible()
  await user.click(screen.getByText('Level 1'))
  await user.selectOptions(focus, 'Light Beam')
  const next = change.mock.calls[1][0]
  expect(next[0]._per).toEqual({ grantedBy: 'Psionic Spells', concentrating: false })
  expect(next[2]._per.concentrating).toBe(true)
  view.rerender(page(next))
  await user.selectOptions(focus, 'None')
  expect(change.mock.calls[2][0][2]._per.concentrating).toBe(false)
})

it('shows excess known spells and updates limits without filtering or deleting the list', async () => {
  const change = vi.fn()
  const user = userEvent.setup()
  const page = (level: number) => (
    <SheetFormulaContext.Provider value={{ klass: { _ref: 'class' }, level }}>
      <FieldRenderer
        name="spells"
        schemaId="dnd-5e-2014"
        definition={definition}
        entries={{ ...entries, class: { name: '术士' } }}
        value={[
          ...Array.from({ length: 5 }, () => ({ _inline: true, level: 0, name: 'Spark' })),
          ...Array.from({ length: 7 }, () => ({ _inline: true, level: 1, name: 'Ward' })),
          ...Array.from({ length: 5 }, () => ({
            _inline: true,
            level: 1,
            name: 'Gift',
            _per: { grantedBy: 'Psionic Spells' },
          })),
        ]}
        onChange={change}
      />
    </SheetFormulaContext.Provider>
  )
  const view = render(page(4))
  expect(screen.getByText('5/5')).toBeVisible()
  expect(screen.getByText('7/5').parentElement).toHaveAttribute('data-over', 'true')
  expect(screen.getByText('Extra spells')).toHaveTextContent('5')
  await user.click(screen.getByText('Cantrips'))
  expect(screen.getByText('7/5')).toBeVisible()
  view.rerender(page(7))
  expect(screen.getByText('7/8').parentElement).toHaveTextContent('1 remaining')
  expect(change).not.toHaveBeenCalled()
})

it('separates the high elf choice from five class cantrips and the psionic gift', () => {
  render(
    <SheetFormulaContext.Provider
      value={{
        klass: { _ref: 'class' },
        level: 4,
        racial_traits: [{ _ref: '5et-cn-51852e83253457fd3849f6d0' }],
      }}
    >
      <FieldRenderer
        name="spells"
        schemaId="dnd-5e-2014"
        definition={definition}
        entries={{ class: { name: '术士' } }}
        value={[
          ...Array.from({ length: 5 }, () => ({ _inline: true, level: 0, name: 'Spark' })),
          { _inline: true, level: 0, name: 'Light', _per: { learnedFrom: '高等精灵' } },
          { _inline: true, level: 0, name: 'Mind Sliver', _per: { grantedBy: '灵能法术' } },
        ]}
      />
    </SheetFormulaContext.Provider>
  )
  expect(screen.getByText('High elf cantrip')).toHaveTextContent('1/1')
  expect(screen.getByText('Cantrip')).toHaveTextContent('5/5')
  expect(screen.getByText('Extra spells')).toHaveTextContent('1')
})

it('counts source choices separately and saves the selected path on the character', async () => {
  const user = userEvent.setup()
  const save = vi.fn()
  const sheet = {
    klass: { _ref: 'class' },
    level: 4,
    _automatic_grants: {
      spell_options: [
        {
          key: 'feat',
          name: 'Magic Initiate',
          paths: ['Wizard', 'Druid'],
          picks: [
            { ranks: [0], count: 2, hint: '' },
            { ranks: [1], count: 1, hint: '' },
          ],
        },
      ],
    },
  }
  render(
    <SpellPathChange.Provider value={save}>
      <SheetFormulaContext.Provider value={sheet}>
        <FieldRenderer
          name="spells"
          schemaId="dnd-5e-2014"
          definition={definition}
          entries={{ class: { name: '术士' }, ...entries }}
          value={[
            { _ref: 'light', _per: { learnedFrom: 'Magic Initiate' } },
            { _ref: 'shield', _per: { grantedBy: 'Other' } },
          ]}
          onChange={vi.fn()}
        />
      </SheetFormulaContext.Provider>
    </SpellPathChange.Provider>
  )
  expect(screen.getByText('Magic Initiate · Cantrip')).toHaveTextContent('1/2')
  expect(screen.getByText('Magic Initiate · Level 1')).toHaveTextContent('0/1')
  expect(screen.getByText('Extra spells')).toHaveTextContent('1')
  await user.selectOptions(screen.getByRole('combobox', { name: 'Magic Initiate' }), 'Wizard')
  expect(save).toHaveBeenCalledWith({ feat: 'Wizard' })
})

it('combines preparation and rank without changing hidden spells or row indexes', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const spells = [
    ...known,
    { _inline: true, name: 'Bless', level: 1, _per: { prepared: true, concentrating: true } },
    { _inline: true, name: 'Aid', level: 2, _per: { alwaysPrepared: true } },
    { _inline: true, name: 'Gift', level: 2, _per: { grantedBy: 'Trait' } },
    { _inline: true, name: 'Feat spell', level: 2, _per: { grantPick: 'feat:2' } },
  ]
  render(
    <SheetFormulaContext.Provider value={{ klass: { name: '法师' }, level: 3 }}>
      <FieldRenderer
        name="spells"
        schemaId="dnd-5e-2014"
        definition={definition}
        entries={entries}
        value={spells}
        onChange={change}
      />
    </SheetFormulaContext.Provider>
  )
  const toggle = screen.getByRole('button', { name: 'Prepared only' })
  await user.click(toggle)
  expect(screen.queryByText('Shield')).toBeNull()
  expect(screen.getByText('Aid')).toBeVisible()
  expect(screen.getByText('Light')).toBeVisible()
  expect(screen.getByText('Gift')).toBeVisible()
  expect(screen.getByText('Feat spell')).toBeVisible()
  await user.click(screen.getByText('Level 1'))
  expect(screen.queryByText('Aid')).toBeNull()
  expect(screen.getByText('Bless')).toBeVisible()
  expect(change).not.toHaveBeenCalled()
  await user.click(screen.getByRole('checkbox'))
  expect(change).toHaveBeenCalledWith([
    ...known,
    { ...spells[2], _per: { prepared: false, concentrating: false } },
    ...spells.slice(3),
  ])
  await user.click(toggle)
  expect(screen.getByText('Shield')).toBeVisible()
})

it('shows spell preparation and row menus only while editing on phones', async () => {
  const user = userEvent.setup()
  const original = window.matchMedia
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({
    ...original(q),
    matches: q === '(max-width: 640px)',
  }))
  try {
    const change = vi.fn()
    const view = render(spellPage('术士', 3, change))
    expect(screen.getByText('Light').style.color).toBe('')
    view.rerender(spellPage('法师', 3, change))
    expect(screen.getByText('Light').style.color).toBe('var(--gold)')
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Prepared only' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getAllByRole('button', { name: 'More actions' })).toHaveLength(2)
    await user.click(screen.getByRole('checkbox'))
    expect(change).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
    expect(change).toHaveBeenCalledTimes(1)
  } finally {
    media.mockRestore()
  }
})

it('remembers both mobile filter states and highlights all usable spells for preparation casters', async () => {
  const user = userEvent.setup()
  const original = window.matchMedia
  const media = vi
    .spyOn(window, 'matchMedia')
    .mockImplementation((q) => ({ ...original(q), matches: q === '(max-width: 640px)' }))
  const page = (
    <SheetFormulaContext.Provider value={{ klass: { name: '法师' }, level: 3 }}>
      <FieldRenderer
        name="spells"
        schemaId="dnd-5e-2014"
        definition={definition}
        entries={entries}
        value={[
          known[0],
          { _ref: 'shield', _per: { prepared: true } },
          { _inline: true, name: 'Gift', level: 2, _per: { alwaysPrepared: true } },
          { _inline: true, name: 'Wand', level: 1, gearSource: 'Item' },
          { _inline: true, name: 'Other', level: 1 },
        ]}
      />
    </SheetFormulaContext.Provider>
  )
  const toggle = () => screen.getByRole('button', { name: 'Prepared only' })
  try {
    const first = render(page)
    for (const name of ['Shield', 'Gift', 'Light', 'Wand'])
      expect(screen.getByText(name).style.color).toBe('var(--gold)')
    expect(screen.getByText('Other').style.color).toBe('')
    await user.click(toggle())
    first.unmount()
    const second = render(page)
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('Other')).toBeNull()
    await user.click(toggle())
    second.unmount()
    render(page)
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('Other')).toBeVisible()
  } finally {
    media.mockRestore()
    localStorage.removeItem('grimoire:characters:mobile-prepared-only')
  }
})
