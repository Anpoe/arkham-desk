import { it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import FieldRenderer from './FieldRenderer'
import { SheetFormulaContext } from './sheetFormulaContext'
import { equipmentAttacks } from './equipmentAttacks'

const sheet = {
  strength_mod: -1,
  dexterity_mod: 3,
  proficiency: 2,
  weapon_proficiencies: '简易',
  _entries: { a: { name: '匕首', damage: '1d4' }, b: { name: '长剑', damage: '1d8' } },
}
const a = { _ref: 'a', _per: { equipped: true } }
it('keeps generated attacks separate from editable rows and responds to equipment changes', () => {
  const change = vi.fn()
  const view = (equipped: boolean, dexterity_mod: number) => (
    <SheetFormulaContext.Provider
      value={{ ...sheet, dexterity_mod, equipment: [{ _ref: 'a', _per: { equipped } }] }}
    >
      <FieldRenderer
        schemaId="dnd-5e-2014"
        name="attacks"
        definition={{
          type: 'list',
          columns: ['name', 'bonus', 'damage', 'notes'].map((key) => ({ key, type: 'text' })),
        }}
        value={[{ name: '手填攻击' }]}
        onChange={change}
      />
    </SheetFormulaContext.Provider>
  )
  const { rerender } = render(view(true, 3))
  expect(screen.getByText('+5')).toBeInTheDocument()
  expect(screen.getByText('1d4+3 穿刺')).toBeInTheDocument()
  rerender(view(true, 4))
  expect(screen.getByText('+6')).toBeInTheDocument()
  rerender(view(false, 4))
  expect(screen.queryByText('匕首')).toBeNull()
  expect(screen.getByDisplayValue('手填攻击')).toBeInTheDocument()
  expect(change).not.toHaveBeenCalled()
})
it('ignores duplicates, zero quantity, non-attacks and missing references', () => {
  expect(
    equipmentAttacks({
      ...sheet,
      equipment: [
        a,
        a,
        { _ref: 'b', _per: { qty: 0, equipped: true } },
        { _inline: true, name: '背包', equipped: true },
        { _ref: 'missing' },
      ],
    })
  ).toHaveLength(1)
})
it('applies 2024 training and retains raw custom damage', () => {
  const rows = equipmentAttacks({
    ...sheet,
    weapon_proficiencies: '',
    weapon_training: '军用',
    equipment: [
      { _ref: 'b', _per: { equipped: true } },
      { _inline: true, name: '自定义', damage: '2d6', _per: { equipped: true } },
    ],
  })
  expect(rows).toMatchObject([
    { bonus: '+1', damage: '1d8-1 挥砍' },
    { bonus: '—', damage: '2d6' },
  ])
})
it('applies shield, size and feat conditions to a 2014 halberd', () => {
  const hero = {
    ...sheet,
    cn_body_count: 1,
    strength_mod: 3,
    weapon_proficiencies: '军用',
    cn_gwm: true,
    cn_polearm: true,
    equipment: [{ _inline: true, name: '长戟', damage: '1d10', _per: { equipped: true } }],
  }
  expect(equipmentAttacks({ ...hero, cn_shield: true })).toMatchObject([
    { bonus: '—', damage: '需卸盾' },
  ])
  expect(equipmentAttacks(hero)).toMatchObject([
    { bonus: '+5', damage: '1d10+3 挥砍' },
    { bonus: '+0', damage: '1d10+13 挥砍' },
    { bonus: '+5', damage: '1d4+3 钝击' },
  ])
  expect(equipmentAttacks({ ...hero, size: '小型' })[0].bonus).toBe('+5 劣势')
})

it('shows the same halberd rules in the inventory and the attack list', async () => {
  const { default: Detail } = await import('./ContentEntryDetail')
  const { container } = render(
    <Detail
      schemaId="dnd-5e-2014"
      originType="item"
      entry={{ data: { name: '长戟', weapon_type: '军用', damage: '1d10' } }}
      typeDefinition={{ fields: { weapon_type: { type: 'text' }, damage: { type: 'text' } } }}
    />
  )
  expect(screen.getByText('军用近战')).toBeInTheDocument()
  expect(screen.getByText('1d10 挥砍')).toBeInTheDocument()
  expect(Array.from(container.querySelectorAll('summary'), (e) => e.textContent)).toEqual([
    '重型',
    '触及',
    '双手',
  ])
  screen.getByText('触及').click()
  expect(screen.getByText(/借机攻击范围/).closest('details')).toHaveAttribute('open')
})

it('uses linked properties and the revised heavy threshold even after translation', () => {
  const hero = {
    ...sheet,
    strength_score: 12,
    strength_mod: 1,
    weapon_proficiencies: '军用',
    cn_body_count: 0,
    cn_revised: 1,
    cn_gwm: true,
    equipment: [
      {
        _inline: true,
        name: '别名',
        damage: '1d10',
        _per: { equipped: true },
        _item_rules: {
          weaponCategory: 'martial',
          type: 'M|XPHB',
          property: ['H|XPHB', 'R|XPHB', '2H|XPHB'],
          dmgType: 'S',
        },
      },
    ],
  }
  expect(equipmentAttacks(hero)).toMatchObject([
    { bonus: '+3 劣势', damage: '1d10+1 挥砍' },
    { bonus: '+3 劣势', damage: '1d10+3 挥砍' },
  ])
  expect(equipmentAttacks({ ...hero, strength_score: 13, size: '小型' })[0].bonus).toBe('+3')
})
it('offers versatile damage only when the second hand is free', () => {
  const hero = { ...sheet, cn_body_count: 0, equipment: [{ _ref: 'b', _per: { equipped: true } }] }
  expect(equipmentAttacks(hero)[1].damage).toBe('1d10-1 挥砍')
  expect(equipmentAttacks({ ...hero, shield: true })).toHaveLength(1)
})

it('keeps magic weapon bonuses separate from ownership and attunement', () => {
  const link = {
    baseItem: '长戟|PHB',
    type: 'M',
    weaponCategory: 'martial',
    property: ['2H', 'R', 'H'],
    bonusWeapon: '+1',
    requiresAttunement: true,
    dmgType: 'S',
  }
  const view = (equipped: boolean, attuned: boolean) =>
    equipmentAttacks({
      ...sheet,
      cn_body_count: 0,
      weapon_proficiencies: '长戟',
      strength_mod: 3,
      _entries: { m: { name: '+1 长戟', damage: '1d10', _item_rules: link } },
      magic_items: [{ _ref: 'm', _per: { equipped, attuned } }],
    })
  expect(view(false, true)).toHaveLength(0)
  expect(view(true, false)[0]).toMatchObject({ bonus: '+5', damage: '1d10+3 挥砍' })
  expect(view(true, true)[0]).toMatchObject({ bonus: '+6', damage: '1d10+4 挥砍' })
})

it('links custom weapons to their base, bonuses and active effects', () => {
  const item = {
    _inline: true,
    name: '星芒',
    _per: {
      equipped: true,
      weapon_base: '匕首',
      weapon_dice: '1d6',
      extra_hit: 2,
      extra_damage: 1,
    },
  }
  const data = { ...sheet, equipment: [item], cn_effect_attack: 1 }
  expect(equipmentAttacks(data)[0]).toMatchObject({ bonus: '+8', damage: '1d6+4 穿刺' })
  item._per.equipped = false
  expect(equipmentAttacks(data)).toEqual([])
})

it.each(['长棍', '法杖', '木质法杖'])(
  'uses the selected base %s for training regardless of display name',
  (weapon_base) => {
    const item = {
      _inline: true,
      name: '自定义武器',
      weapon_type: '军用远程',
      damage: '1d6+1 钝击',
      _per: { equipped: true, weapon_base, extra_hit: 1 },
    }
    const hero = { ...sheet, weapon_proficiencies: '长棍、轻弩', equipment: [item] }
    expect(equipmentAttacks(hero)).toMatchObject([{ bonus: '+2', damage: item.damage }])
    expect(equipmentAttacks({ ...hero, cn_effect_attack: 1 })[0].bonus).toBe('+3')
  }
)
it('uses the weapon category without guessing from custom suffixes', () => {
  const item = { _inline: true, name: '测试之杖', damage: '1d6', _per: { equipped: true } }
  expect(equipmentAttacks({ ...sheet, equipment: [item] })[0].bonus).toBe('—')
  expect(
    equipmentAttacks({ ...sheet, equipment: [{ ...item, weapon_type: '简易远程' }] })[0].bonus
  ).toBe('+5')
})

it('applies dueling only to a lone one-handed melee weapon, including with a shield', () => {
  const sword = { _ref: 'b', _per: { equipped: true } }
  const hero = { ...sheet, cn_body_count: 0, cn_dueling: true, equipment: [sword] }
  expect(equipmentAttacks(hero).map((r) => r.damage)).toEqual(['1d8+1 挥砍', '1d10-1 挥砍'])
  expect(equipmentAttacks({ ...hero, cn_shield: true })[0].damage).toBe('1d8+1 挥砍')
  expect(equipmentAttacks({ ...hero, equipment: [sword, a] })[0].damage).toBe('1d8-1 挥砍')
  const bow = { _inline: true, name: '长弓', damage: '1d8', equipped: true }
  expect(equipmentAttacks({ ...hero, cn_archery: true, equipment: [bow] })[0]).toMatchObject({
    bonus: '+5',
    damage: '1d8+3 穿刺',
  })
})
