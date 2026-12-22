import { retainTerms } from './termIndex'
import { beforeAll, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import DetailText from './DetailText'
const fields = { description: { type: 'textarea' } }
vi.mock('../../api', () => ({
  content: {
    terms: async () => ({
      terms: [
        ['属性值提升', 'feature', 'other', { klass: '野蛮人', level: 4 }],
        ['属性值提升', 'feature', 'later', { klass: '术士', level: 12 }],
        ['属性值提升', 'feature', 'match', { klass: '术士', level: 4 }],
        ['术法点', 'feature', 'points'],
        ['油腻', 'rule', 'x'],
        ['油腻术', 'spell', 'a'],
        ['倒地', 'rule', 'b'],
      ],
      types: { feature: { fields }, spell: { fields }, rule: { fields } },
    }),
    resolve: async () => ({
      entries: {
        match: { data: { name: '属性值提升', description: '术士四级说明' } },
        a: { data: { name: '油腻术', description: '油腻术使其倒地' } },
        b: { data: { name: '倒地', description: '状态说明' } },
      },
    }),
  },
}))
beforeAll(() => {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
})
it('matches the source class and level without a redundant picker', async () => {
  render(
    <DetailText
      schemaId="dnd-5e-2014"
      ownName="替换术法"
      source={{ class: '术士', level: 4 }}
      body="获得属性值提升时"
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: '属性值提升' }))
  await screen.findByText('术士四级说明')
  expect(screen.queryByLabelText('同名词条')).toBeNull()
})
it('opens the longest reference and follows links inside a definition', async () => {
  render(<DetailText schemaId="dnd-5e-2014" ownName="浪涌" body="施展油腻术，持续1分钟" />)
  const link = await screen.findByRole('button', { name: '油腻术' })
  expect(screen.getByText('1分钟').tagName).toBe('STRONG')
  fireEvent.click(link)
  fireEvent.click(await screen.findByRole('button', { name: '倒地' }))
  await screen.findByText('状态说明')
  expect(screen.getAllByRole('button', { name: '油腻术' })).toHaveLength(1)
  fireEvent.click(screen.getAllByLabelText('关闭')[1])
  expect(screen.queryByText('状态说明')).toBeNull()
})

it('links each name once per paragraph, preserving ordinary text', async () => {
  render(
    <DetailText schemaId="dnd-5e-2014" ownName="浪涌" body={'油腻术，油腻术。\n再次施展油腻术。'} />
  )
  expect(await screen.findAllByRole('button', { name: '油腻术' })).toHaveLength(2)
})

it('groups only consecutive standalone links and keeps the dialog usable', async () => {
  render(
    <DetailText
      schemaId="dnd-5e-2014"
      ownName="测试"
      body={'倒地\n施展油腻术。\n油腻术\n倒地\n1分钟\n油腻术'}
    />
  )
  const list = await screen.findByRole('list')
  expect(list.children).toHaveLength(2)
  expect(screen.getAllByRole('list')).toHaveLength(1)
  expect(screen.getByText('1分钟').closest('p')).not.toBeNull()
  fireEvent.click(list.querySelector('button')!)
  await screen.findByRole('dialog', { name: '油腻术' })
})

it('renders imported tables with linked headers and leaves surrounding prose intact', async () => {
  render(
    <DetailText
      schemaId="dnd-5e-2014"
      ownName="灵活施法"
      body={
        '生成法术位\n法术位环阶 | 术法点消耗\n1环 | 2\n2环 | 3\n3环 | 5\n4环 | 6\n5环 | 7\n法术位转换术法点'
      }
    />
  )
  expect(
    await within(screen.getByRole('table')).findByRole('button', { name: '术法点' })
  ).toBeInTheDocument()
  expect(screen.getAllByRole('row')).toHaveLength(6)
  expect(screen.getByText('法术位转换').closest('p')).not.toBeNull()
})
it('supports Markdown separators and clickable cells', async () => {
  render(
    <DetailText
      schemaId="dnd-5e-2014"
      ownName="浪涌"
      body={'| d100 | 效应 |\n| --- | --- |\n| 19-20 | 施展油腻术。 |'}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: '油腻术' }))
  await screen.findByRole('dialog', { name: '油腻术' })
  expect(screen.getAllByRole('row')).toHaveLength(2)
})
it('keeps isolated pipes and uneven rows as paragraphs', () => {
  render(<DetailText ownName="说明" body={'甲 | 乙\n说明\n名称 | 数量\n甲 | 2 | 3\n乙 | 4'} />)
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.getByText('甲 | 乙')).toBeInTheDocument()
})

it('renders linked lists synchronously even after closing all details', async () => {
  let release: () => void = () => {}
  await new Promise<void>((resolve) => {
    release = retainTerms('preloaded', () => resolve())
  })
  try {
    for (let i = 0; i < 2; i++) {
      const view = render(<DetailText schemaId="preloaded" ownName="测试" body={'油腻术\n倒地'} />)
      expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(2)
      view.unmount()
    }
  } finally {
    release()
  }
})

it('recognizes sections, examples and repeated captions without losing incomplete lines', () => {
  render(
    <DetailText
      ownName="灵活施法"
      body={
        '生成法术位\n你可以将未使用的术法点转换为法术位。\n例如，你可以选择其中一个。\n生成法术位\n环阶 | 消耗\n1环 | 2\n2环 | 3\n法术\n法术\n法器\n你可以使用奥术法器，作为你施展术士法术时的法器。'
      }
    />
  )
  expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['生成法术位', '法器'])
  expect(screen.getByText(/^例如/)).toHaveClass('detail-example')
  expect(screen.getAllByText('法术')).toHaveLength(2)
  expect(screen.getByText('生成法术位').tagName).toBe('H4')
  expect(screen.getByRole('table', { name: '生成法术位' })).toBeInTheDocument()
})

it.each(['魅力', '智力', '感知', '施法属性'])('restores both spell formulas with %s', (ability) => {
  const body = '施法属性\n法术的豁免DC和攻击检定，则使用你的' + ability + '调整值。\n法术\n法术'
  const { container } = render(<DetailText ownName="施法" body={body} />)
  const terms = '你的熟练加值＋你的' + ability + '调整值'
  expect(container.querySelector('.detail-spell-formulas')).toHaveTextContent(
    '法术豁免DC＝8＋' + terms + '法术攻击调整值＝' + terms
  )
})

it('restores a standalone save DC without consuming the next feature', () => {
  render(<DetailText ownName="Ki" body={'其豁免DC如下：\nKi\n疾风连击'} />)
  expect(screen.getByText('气豁免DC').parentElement).toHaveTextContent(
    '8＋你的熟练加值＋你的感知调整值'
  )
  expect(screen.getByText('疾风连击')).toBeVisible()
})
