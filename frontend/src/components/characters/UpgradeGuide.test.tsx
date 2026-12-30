import { fireEvent, render, screen, within } from '@testing-library/react'
import { content } from '../../api'
import { expect, it, vi } from 'vitest'
import UpgradeGuide from './UpgradeGuide'
import { progression, upgradeSteps } from './upgradeSteps'

it('keeps each crossed improvement and separates subclass features from earlier levels', () => {
  const fighter = {
    name: '战士',
    progression_4: '3 级 · 战士子职；4 级 · 属性值提升',
    progression_6: '4 级 · 属性值提升；6 级 · 属性值提升',
    progression_20: '20 级 · 额外攻击',
  }
  expect(progression(fighter, 6)).toBe('属性值提升')
  const steps = upgradeSteps(
    fighter,
    { name: '战斗大师', progression_3: '3 级 · 战技' },
    2,
    6,
    true
  )
  expect(steps.filter((s) => s.id === 'ability').map((s) => s.level)).toEqual([4, 6])
  expect(steps.some((s) => s.id === 'subclass')).toBe(false)
  expect(steps.some((s) => s.id === 'options' && s.level === 3)).toBe(true)
})
it('uses edition, subclass and class-specific milestones', () => {
  const ids = (name: string, level: number, modern: boolean) =>
    upgradeSteps({ name }, {}, level - 1, level, modern).map((s) => s.id)
  expect(ids('法师', 2, false)).toContain('subclass')
  expect(ids('法师', 2, true)).not.toContain('subclass')
  expect(ids('魔契师', 5, false)).toContain('options')
  expect(ids('术士', 10, true)).toContain('options')
  expect(ids('专家协力者', 3, true)).not.toContain('subclass')
  expect(ids('游荡者', 10, true)).toContain('ability')
  expect(ids('战士', 19, true)).toContain('boon')
})
it('waits for the saved level, resumes confirmed steps, and clears on a downgrade', () => {
  const key = 'test-upgrade'
  const guide = (level: number, local = level) => (
    <UpgradeGuide
      document={{ id: 'dnd-5e-2024', fields: { level: { type: 'number' } } }}
      saved={{ level }}
      data={{ level: local, klass: { _inline: true, name: '战士' } }}
      storageKey={key}
      busy={false}
      blocked={false}
    />
  )
  const first = render(guide(1, 2))
  expect(screen.queryByRole('dialog')).toBeNull()
  first.rerender(guide(2))
  const dialog = screen.getByRole('dialog')
  const toggle = dialog.querySelector<HTMLButtonElement>('.upgrade-toggle')!
  fireEvent.click(toggle)
  fireEvent.click(dialog.querySelector('.upgrade-editor button')!)
  expect(toggle).toHaveFocus()
  expect(within(dialog).getByRole('meter')).toHaveAttribute('value', '1')
  first.unmount()
  const next = render(guide(2))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button'))
  expect(screen.getByRole('meter')).toHaveAttribute('value', '1')
  next.rerender(guide(1))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(key)).toBeNull()
})

it.each(['2014', '2024'])(
  'offers structured paladin styles in %s and preserves other picks',
  async (year) => {
    const modern = year === '2024'
    const field = modern ? 'feats' : 'optional_features'
    const browse = vi.spyOn(content, 'browse').mockResolvedValue({
      page: 1,
      page_size: 100,
      total: 2,
      entries: ['防御', '守护'].map((name) => ({
        content_type: modern ? 'feat' : 'rule',
        entry_id: name,
        name,
        data: { description: name + '说明' },
        source: 'PHB',
      })),
    })
    const change = vi.fn()
    const keep = { _ref: 'unrelated' }
    const guide = (level: number, rows = [keep]) => {
      const data = {
        level,
        klass: { _inline: true, name: '圣武士', progression_2: '2 级 · 战斗风格' },
        [field]: rows,
        features: level === 2 ? [{ _ref: 'style' }] : [],
      }
      return (
        <UpgradeGuide
          document={{
            id: 'dnd-5e-' + year,
            fields: { level: { type: 'number' }, additional_features: { type: 'text' } },
          }}
          entries={{ style: { name: '战斗风格', level: 2 } }}
          saved={data}
          data={data}
          storageKey={'paladin' + year}
          busy={false}
          blocked={false}
          onChange={change}
        />
      )
    }
    try {
      const view = render(guide(1))
      view.rerender(guide(2))
      expect(view.container.querySelector('.upgrade-launch')).toHaveTextContent('')
      expect(view.container.querySelector('.upgrade-line')).toBeNull()
      fireEvent.click(view.container.querySelectorAll('.upgrade-toggle')[1])
      const defense = await screen.findByRole('button', { name: '防御' })
      expect(browse).toHaveBeenCalledWith(
        'dnd-5e-' + year,
        modern ? 'feat' : 'rule',
        expect.objectContaining({ filters: expect.objectContaining({ upgrade_option: 'FS:P' }) })
      )
      expect(screen.queryByRole('textbox')).toBeNull()
      fireEvent.click(defense)
      expect(change).toHaveBeenCalledWith(field, [keep, { _ref: '防御', _source: 'PHB' }])
      view.rerender(guide(2, [keep, { _ref: '防御' }]))
      fireEvent.click(screen.getByRole('button', { name: '守护' }))
      expect(change).toHaveBeenLastCalledWith(field, [keep, { _ref: '守护', _source: 'PHB' }])
    } finally {
      browse.mockRestore()
    }
  }
)
it('combines crossed choices and distinguishes subclass catalogs', () => {
  const group = (name: string, sub: string, from: number, to: number) =>
    upgradeSteps({ name }, { name: sub }, from, to, false).find((step) => step.family)
  expect(group('战士', '战斗大师', 2, 7)).toMatchObject({ family: 'MV:B', amount: 5 })
  expect(group('战士', '魔射手', 2, 3)).toMatchObject({ family: 'AS', amount: 2 })
  expect(group('战士', '符文骑士', 2, 3)).toMatchObject({ family: 'RN', amount: 2 })
  expect(group('武僧', '四象宗', 2, 3)).toMatchObject({ family: 'ED' })
})

it('does not turn an improved superiority die into additional maneuver picks', () => {
  const steps = upgradeSteps(
    { name: '战士' },
    { name: '战斗大师', progression_18: '18 级 · 精通卓越战技(d12)' },
    17,
    18,
    false
  )
  expect(steps.some((step) => step.family === 'MV:B')).toBe(false)
})
it('opens a dedicated choice for a new subclass and requires a selection', () => {
  const group = {
    key: 'hunter',
    level: 3,
    title: '猎杀技艺',
    options: { 巨像屠夫: [], 灭族者: [] },
  }
  const change = vi.fn()
  const guide = (level: number, pick?: string) => {
    const data = {
      level,
      klass: { _inline: true, name: '游侠' },
      subclass: { _inline: true, name: '猎人' },
      _automatic_grants: { feature_choices: level === 3 ? [group] : [] },
      _feature_choices: { hunter: pick },
    }
    return (
      <UpgradeGuide
        storageKey="hunter-guide"
        busy={false}
        blocked={false}
        data={data}
        saved={data}
        onChange={change}
        document={{ id: 'dnd-5e-2024', fields: { level: { type: 'number' } } }}
      />
    )
  }
  const view = render(guide(2))
  view.rerender(guide(3))
  fireEvent.click(screen.getByRole('button', { name: /猎杀技艺/ }))
  const confirm = view.container.querySelector('.upgrade-editor > button')!
  expect(confirm).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '灭族者' }))
  expect(change).toHaveBeenCalledWith('_feature_choices', { hunter: '灭族者' })
  view.rerender(guide(3, '灭族者'))
  expect(confirm).toBeEnabled()
  expect(screen.getByRole('button', { name: '灭族者' })).toHaveAttribute('aria-pressed', 'true')
})
it('reads expansion progression from tables and level headings and uses the correct class identity', () => {
  const klass = {
    name: '术士',
    source_book: '魔兽世界',
    description: '| 2 | 秘法回流 | 3 |\n| 10 | 子职特性 | 7 |',
  }
  const sub = {
    name: '邪魔宗主',
    source_book: '魔兽世界',
    description: '3级：邪魔宗主 · Fiend\n6级：黑暗强运 · Luck',
  }
  expect(progression(klass, 2)).toBe('秘法回流')
  expect(progression(sub, 6)).toBe('黑暗强运')
  expect(upgradeSteps(klass, sub, 1, 2, true).find((step) => step.family)).toMatchObject({
    family: 'EI',
  })
})

it('formats granted features and spells and keeps credits inside the entry', async () => {
  const terms = vi.spyOn(content, 'terms').mockResolvedValue({
    types: {},
    terms: [['引导神力', 'feature', 'channel', {}]],
  })
  const guide = (level: number) => {
    const data = {
      level,
      klass: { _inline: true, name: '圣武士' },
      features: level === 3 ? [{ _ref: 'oath' }] : [],
      spells: level === 3 ? [{ _ref: 'bane' }] : [],
    }
    return (
      <UpgradeGuide
        document={{ id: 'dnd-5e-2014', fields: { level: { type: 'number' } } }}
        saved={data}
        data={data}
        entries={{
          oath: {
            name: '复仇之誓',
            level: 3,
            description: '引导神力\n出处　玩家手册\n翻译　不全书',
          },
          bane: { name: '灾祸术', description: '**豁免**' },
        }}
        storageKey="upgrade-format"
        busy={false}
        blocked={false}
      />
    )
  }
  try {
    const view = render(guide(2))
    view.rerender(guide(3))
    fireEvent.click(screen.getByText('复仇之誓'))
    expect(await screen.findByRole('button', { name: '引导神力' })).toHaveAttribute(
      'aria-haspopup',
      'dialog'
    )
    expect(terms).toHaveBeenCalledWith('dnd-5e-2014')
    const credits = screen.getByText('出处')
    expect(credits.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(credits)
    expect(screen.getByText('翻译 不全书')).toBeVisible()
    fireEvent.click(screen.getByText('灾祸术'))
    expect(await screen.findByText('豁免', { selector: 'strong' })).toBeVisible()
  } finally {
    terms.mockRestore()
    localStorage.removeItem('upgrade-format')
  }
})
