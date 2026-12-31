import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { NpcData } from './NpcData'
import { normalizeMonsterHeader, parseMonster } from './monsterStats'
import { PrepReport } from './PrepReport'
import type { Module } from './store'

describe('保真备团', () => {
  it('renders the existing inline monster without mixing the filament HP using the original stat card', () => {
    const text =
      'AC 16，HP 58（9d8+18），速度20尺，攀爬20尺。力量16 敏捷13 体质14 智力3 感知10 魅力3。察觉+2，隐匿+5。CR 3（700 XP）。黏丝60尺，丝线AC 15、HP 5。'
    const e = { id: 'm', name: '洞穴渔夫', kind: '怪物', text: '', numbers: text }
    const { container } = render(
      <NpcData e={e} m={{ id: 'a', title: '测试', entries: [e], system: 'dnd' }} />
    )
    expect(container.querySelectorAll('.record-stat-vitals > div')).toHaveLength(3)
    expect(container.querySelectorAll('.record-stat-abilities > div')).toHaveLength(6)
    expect(container.textContent).toContain('丝线AC 15、HP 5')
    expect(screen.getByText('58（9d8+18）')).toBeVisible()
    expect(parseMonster(text).scores.力量).toBe('16')
    expect(normalizeMonsterHeader(text.replace('力量16', '力量16（+4）'))).toContain('力量16（+4）')
    expect(e.numbers).toBe(text)
  })
  it('keeps complete action paragraphs and uncertain original text', () => {
    const actions =
      '护甲等级：14\n生命值：40\n【动作】\n爪击。命中后造成伤害，HP 5时仍可使用。\n【反应】\n潜伏。'
    expect(normalizeMonsterHeader(actions)).toEqual(actions)
    expect(normalizeMonsterHeader('未知的原始排版')).toBe('未知的原始排版')
  })
  it('keeps draft, corrections and parser warnings separate from active issues', () => {
    const e = { id: 'a', name: '守卫', text: '门口', kind: '人物' }
    const m: Module = {
      id: 'a',
      title: '测试',
      system: 'dnd',
      entries: [e],
      prepReport: ['守卫 · 披露缺失'],
      fidelity: {
        total: 1,
        state: '存在待核对项',
        ranges: [[1, 1]],
        raw: {},
        pages: {},
        draft: [e],
        parserWarnings: ['旧提示'],
        history: [{ page: 1, reason: '校正', entry: 'a', field: 'numbers' }],
      },
    }
    render(
      <MemoryRouter>
        <PrepReport m={m} inspect={() => {}} />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: /备团报告/ }))
    expect(screen.getByText('守卫 · 披露缺失')).toBeVisible()
    expect(screen.getByText('定位条目')).toBeEnabled()
    expect(screen.getByText(/下载初稿|Save draft/)).toBeEnabled()
    expect(screen.getByText('旧提示')).not.toBeVisible()
    fireEvent.click(screen.getByText(/初稿提示|Initial warnings/))
    expect(screen.getByText('旧提示')).toBeVisible()
  })
})
