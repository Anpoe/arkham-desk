import { it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BattlePanel, { resources } from './BattlePanel'

const inline = (name: string) => ({ _inline: true, name })
const paladin = { klass: { _ref: 'p' }, charisma_mod: 3 }
const entries = { p: { name: '圣武士' } }

it('keeps passive legacy abilities out and merges selected ancestry options', () => {
  const sheet = {
    level: 5,
    features: [inline('料敌机先')],
    feats: [inline('巫师杀手')],
    racial_traits: [inline('石中精妙'), inline('化形'), inline('化形 (兽皮)')],
  }
  expect(resources(sheet, {})).toEqual([['化形', 3]])
  expect(resources({ ...sheet, cn_revised: 1 }, {})).toEqual([
    ['料敌机先', 1],
    ['巫师杀手', 1],
    ['石中精妙', 3],
    ['化形', 3],
  ])
})

it('tracks separate free spells and uses granted caps for subclass features', () => {
  const sheet = {
    level: 9,
    wisdom_mod: 3,
    features: [inline('守御闪光'), inline('奥术射击')],
    racial_traits: [inline('费尔伯格人魔法')],
  }
  expect(resources(sheet, {})).toEqual([
    ['守御闪光', 3],
    ['奥术射击', 2],
    ['费尔伯格人魔法·侦测魔法', 1],
    ['费尔伯格人魔法·易容术', 1],
  ])
})

it('keeps legacy Divine Sense separate and uses the raw modifier', () => {
  const pools = (level: number, charisma_mod: number) =>
    Object.fromEntries(resources({ ...paladin, level, charisma_mod }, entries))
  expect(pools(1, 0)).toEqual({ 圣疗池: 5, 神圣感知: 1 })
  expect(pools(1, -1)).toEqual({ 圣疗池: 5 })
  expect(pools(14, 3)).toEqual({ 圣疗池: 70, 神圣感知: 4, 引导神力: 1, 净化之触: 3 })
})
it('uses one revised Channel Divinity pool including Divine Sense', () => {
  const pools = (level: number) =>
    Object.fromEntries(
      resources(
        { ...paladin, cn_revised: 1, level, features: [inline('引导神力'), inline('神圣感知')] },
        entries
      )
    )
  expect(pools(2)).toEqual({ 圣疗池: 10, 圣武斩: 1 })
  expect(pools(3)).toEqual({ 圣疗池: 15, 圣武斩: 1, '引导神力（神圣感知）': 2 })
  expect(pools(11)).toEqual({ 圣疗池: 55, 圣武斩: 1, '引导神力（神圣感知）': 3, 信实坐骑: 1 })
})
it('counts only granted options and filters later features', () => {
  const sheet = {
    level: 7,
    features: [inline('卓越战技'), inline('卓越战技'), { ...inline('预兆'), level: 9 }],
    feats: [inline('超魔导师')],
    species_traits: [inline('吐息武器')],
    cn_revised: 1,
  }
  expect(resources(sheet, {})).toEqual([
    ['卓越骰', 5],
    ['超魔导师术法点', 2],
    ['吐息武器', 3],
  ])
  expect(resources({ ...sheet, features: [], species_traits: [] }, {})).toEqual([
    ['超魔导师术法点', 2],
  ])
})
it('uses independent arcanum slots and edition-specific recovery limits', () => {
  expect(resources({ klass: inline('魔契师'), level: 13 }, {})).toEqual([
    ['玄奥秘法（6环）', 1],
    ['玄奥秘法（7环）', 1],
  ])
  const sheet = { klass: inline('武僧'), level: 6, wisdom_mod: 4, features: [inline('混元体')] }
  expect(resources(sheet, {})).toContainEqual(['混元体', 1])
  expect(resources({ ...sheet, cn_revised: 1 }, {})).toEqual([
    ['专注点', 6],
    ['运转周天', 1],
    ['混元体', 4],
  ])
})
it.each([false, true])('spends and restores Divine Sense on mobile=%s', async (mobileCombat) => {
  const user = userEvent.setup()
  const change = vi.fn()
  const custom = { name: '其他', cap: 2, used: 1 }
  const data = { battle_resources: [custom, { name: '神圣感知', used: 1 }] }
  render(
    <BattlePanel
      mobileCombat={mobileCombat}
      data={data}
      sheet={paladin}
      entries={entries}
      schema={{}}
      spells={false}
      change={change}
    />
  )
  const control = screen.getByLabelText(mobileCombat ? '神圣感知已用 2' : '消耗神圣感知')
  if (mobileCombat) await user.pointer([{ keys: '[TouchA]', target: control }])
  else {
    control.focus()
    await user.keyboard('{Enter}')
  }
  expect(change).toHaveBeenCalledWith('battle_resources', [custom, { name: '神圣感知', used: 2 }])
  await user.click(screen.getByText('长休'))
  await user.click(screen.getByText('确认长休'))
  expect(change).toHaveBeenCalledWith('battle_resources', [custom, { name: '神圣感知', used: 0 }])
})

it.each([false, true])('keeps spent charges after catalog renames on mobile=%s', async (mobileCombat) => {
  const user = userEvent.setup()
  const change = vi.fn()
  const custom = { name: '墓穴惊嚎', cap: 4, used: 3 }
  render(
    <BattlePanel
      mobileCombat={mobileCombat}
      data={{ battle_resources: [custom, { name: '墓穴惊嚎', used: 1 }] }}
      sheet={{ level: 5, features: [{ _ref: 'feature' }] }}
      entries={{ feature: { name: '墓冢哀嚎' } }}
      schema={{}}
      spells={false}
      change={change}
    />
  )
  const control = screen.getByLabelText(mobileCombat ? '墓冢哀嚎已用 2' : '消耗墓冢哀嚎')
  if (mobileCombat) await user.pointer([{ keys: '[TouchA]', target: control }])
  else await user.click(control)
  expect(change).toHaveBeenCalledWith('battle_resources', [custom, { name: '墓冢哀嚎', used: 2 }])
})
