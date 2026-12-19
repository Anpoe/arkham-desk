import { it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BattlePanel, { resources } from './BattlePanel'
import { content } from '../../api'
import DetailText from './DetailText'

it('tracks resource caps by edition, level and feat', () => {
  const sheet = { level: 7, klass: { _ref: 's' }, feats: [{ _ref: 'f' }], proficiency: 3 }
  const entries = { s: { name: '术士' }, f: { name: '幸运' } }
  expect(resources(sheet, entries)).toEqual([
    ['术法点', 7],
    ['幸运点', 3],
  ])
  expect(resources({ ...sheet, cn_revised: 1, proficiency: 4 }, entries)).toContainEqual([
    '幸运点',
    4,
  ])
})
it('ends temporary effects and concentration without spending slots or recovering resources', async () => {
  const change = vi.fn()
  const keep = { name: '法师护甲', caster: '自身', temporary: false, duration: '8小时' }
  const data = {
    battle_effects: [keep, { name: '庇护术', caster: '队友', temporary: true, duration: '1分钟' }],
    death_success_1: true,
    spells: [{ _inline: true, name: '祝福术', _per: { prepared: true, concentrating: true } }],
  }
  render(
    <BattlePanel data={data} sheet={data} entries={{}} schema={{}} spells={false} change={change} />
  )
  await userEvent.click(screen.getByText('结束战斗'))
  expect(change).not.toHaveBeenCalled()
  await userEvent.click(screen.getByText('确认结束'))
  expect(change).toHaveBeenCalledWith('battle_effects', [keep])
  expect(change).toHaveBeenCalledWith('death_success_1', false)
  expect(change).toHaveBeenCalledWith('spells', [
    { ...data.spells[0], _per: { prepared: true, concentrating: false } },
  ])
  expect(change).toHaveBeenCalledTimes(3)
})
it('renders headings and emphasis in entry text', () => {
  render(<DetailText ownName="说明" body={'## 特质\n\n*斜体* 和 **粗体**'} />)
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('特质')
  expect(screen.getByText('斜体').tagName).toBe('EM')
  expect(screen.getByText('粗体').tagName).toBe('STRONG')
})

it('retains spell text and separates reading from editing an effect', async () => {
  const change = vi.fn()
  const data = {
    spells: [{ _inline: true, name: '庇护术', duration: '1分钟', description: '为目标提供庇护。' }],
  }
  const props = { sheet: data, entries: {}, schema: {}, spells: true, change }
  const view = render(<BattlePanel {...props} data={data} />)
  await userEvent.selectOptions(screen.getByLabelText('自己施法'), '0')
  const effects = change.mock.calls[0][1]
  expect(effects[0]).toMatchObject({ description: '为目标提供庇护。' })
  view.rerender(<BattlePanel {...props} data={{ ...data, battle_effects: effects }} />)
  await userEvent.click(screen.getByText(/庇护术 ·/))
  expect(screen.getByText('为目标提供庇护。')).toBeVisible()
  expect(screen.queryByLabelText('额外 AC')).toBeNull()
  await userEvent.click(screen.getByLabelText('编辑庇护术'))
  expect(screen.getByLabelText('额外 AC')).toBeVisible()
})

it('looks up legacy effects by exact spell name only when opened', async () => {
  const browse = vi.spyOn(content, 'browse').mockResolvedValue({
    page: 1,
    page_size: 50,
    total: 2,
    entries: [
      {
        entry_id: 'other',
        content_type: 'spell',
        source: 'test',
        name: '异界庇护术',
        data: { description: '其他法术' },
      },
      {
        entry_id: 'sanctuary',
        content_type: 'spell',
        source: 'test',
        name: '庇护术',
        data: { description: '旧卡描述' },
      },
    ],
  })
  try {
    render(
      <BattlePanel
        spells
        data={{ battle_effects: [{ name: '庇护术', caster: '队友' }] }}
        sheet={{}}
        entries={{}}
        schema={{}}
      />
    )
    expect(browse).not.toHaveBeenCalled()
    await userEvent.click(screen.getByText(/庇护术 ·/))
    expect(await screen.findByText('旧卡描述')).toBeVisible()
    expect(screen.queryByText('其他法术')).toBeNull()
  } finally {
    browse.mockRestore()
  }
})
