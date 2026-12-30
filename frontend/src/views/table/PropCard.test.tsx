import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import PropCard from './PropCard'
import { staticPage } from './PropFrame'
import type { TableProp, PropPanel } from './tableProps'
import { applyPropChanges } from './tableProps'
import type { State, Module } from './store'

const item: TableProp = {
  id: 'short',
  origin: 'one',
  owner: 'pc',
  name: '银质怀表',
  description: '短链',
  template: 'item-v1',
}
const state: State = {
  actors: [{ id: 'pc', name: '安娜', items: ['电池', '银币', '银币'], stats: {} }],
  props: [item],
  scene: '码头',
  known: [],
  time: '',
  goals: [],
}
const module: Module = { id: 'm', system: 'coc', title: '钟楼', entries: [] }
const panel: PropPanel = { kind: 'watch_open', mode: 'dialog', text: '表盖已打开', schema: 1 }
const props = {
  state,
  module,
  item,
  onView: vi.fn(),
  view: {},
  onClose: vi.fn(),
  onAction: vi.fn(),
}

it('requires a matching appearance revision and preserves the other watch and previous view', () => {
  const other = { ...item, id: 'long', description: '长链' }
  const before = { ...state, props: [item, other] }
  const change = { id: 'short', previous: 'one', panel }
  const next = applyPropChanges(before, 'two', [change])
  expect(next.props[1]).toBe(other)
  expect(next.props[0]).toEqual({ ...item, panel, version: 'two' })
  expect(before.props[0].panel).toBeUndefined()
  expect(() => applyPropChanges({ ...state, props: next.props }, 'three', [change])).toThrow()
})
it('does not load a removed or hidden attachment; text remains usable', async () => {
  const onAction = vi.fn()
  render(
    <PropCard
      {...props}
      onAction={onAction}
      item={{ ...item, art: { kind: 'map', digest: 'v', id: 'hidden' } }}
    />
  )
  expect(screen.queryByRole('img')).toBeNull()
  const user = userEvent.setup()
  await user.type(screen.getByRole('textbox'), '轻轻敲击{Enter}')
  expect(onAction).toHaveBeenCalledWith('describe', '轻轻敲击')
})
it('remembers clicks on mail without asking for a host turn', async () => {
  const onView = vi.fn(),
    onAction = vi.fn()
  const record = {
    ...item,
    panel: { ...panel, kind: 'terminal' as const, text: '第一封\n\n第二封' },
  }
  const { rerender } = render(
    <PropCard {...props} item={record} onView={onView} onAction={onAction} />
  )
  await userEvent.click(screen.getByRole('button', { name: /第二封/ }))
  expect(onView).toHaveBeenCalledWith({ page: 1, read: [0, 1] })
  expect(onAction).not.toHaveBeenCalled()
  rerender(
    <PropCard {...props} item={record} onAction={onAction} view={{ page: 1, read: [0, 1] }} />
  )
  await userEvent.click(screen.getByRole('button', { name: '摘录首行' }))
  expect(onAction).toHaveBeenCalledWith('extract', '第二封')
})
it('keeps tuning local, disables stations outside their scene and asks before spending', async () => {
  const onView = vi.fn(),
    onAction = vi.fn()
  const radio = {
    ...item,
    panel: { ...panel, kind: 'radio' as const, scene: '码头', channels: { '99.2': '海浪' } },
  }
  const { rerender } = render(
    <PropCard {...props} item={radio} onView={onView} onAction={onAction} />
  )
  fireEvent.change(screen.getByRole('slider'), { target: { value: 992 } })
  expect(onView).toHaveBeenCalledWith({ frequency: 992 })
  expect(onAction).not.toHaveBeenCalled()
  rerender(
    <PropCard
      {...props}
      view={{ frequency: 992 }}
      state={{ ...state, scene: '旧宅' }}
      item={radio}
    />
  )
  expect(screen.getByRole('button', { name: /收听/ })).toBeDisabled()
  expect(screen.queryByText(/海浪/)).toBeNull()
  rerender(<PropCard {...props} view={{ frequency: 992 }} item={radio} onAction={onAction} />)
  await userEvent.click(screen.getByRole('button', { name: /收听/ }))
  expect(onAction).toHaveBeenCalledWith('listen', '99.2')
})
it('requires a second press to buy at the displayed price', async () => {
  const onAction = vi.fn()
  render(
    <PropCard
      {...props}
      item={{ ...item, panel: { ...panel, kind: 'shop', scene: '码头', text: '电池|2|3|银币' } }}
      onAction={onAction}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: /电池/ }))
  expect(onAction).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /确认购买/ }))
  expect(onAction).toHaveBeenCalledWith('buy', '电池|2|3|银币')
})
it('limits static content to a sandboxed document with formatting and no active resources', () => {
  const html =
    '<style>p{color:blue}</style><form><a href="/account">文本</a></form><p style="color:red;position:fixed">正文</p><svg><circle r="2"/></svg><img src="/unavailable">'
  const doc = staticPage(html, false)
  expect(doc).toContain('正文')
  expect(doc).toContain('color:red')
  expect(doc).toContain('<circle')
  expect(doc).not.toMatch(/account|position:fixed|unavailable|<form|color:blue/)
  expect(staticPage('x'.repeat(16001), false)).toBe('')
  render(
    <PropCard
      {...props}
      item={{ ...item, panel: { ...panel, kind: 'html', html, script: 'return {}' } }}
    />
  )
  // jsdom does not expose iframe sandbox support. Chromium exercises the real frame.
  if ('sandbox' in document.createElement('iframe'))
    expect(screen.getByTitle('道具文档')).toHaveAttribute('sandbox', '')
  else expect(screen.queryByTitle('道具文档')).toBeNull()
  expect(screen.getByText(panel.text)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '启用本次交互' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('migrates read positions by public mail content and drops incompatible program values', () => {
  const terminal = { ...panel, kind: 'terminal' as const, text: '旧信\n\n第二封' }
  const previous = {
    ...state,
    props: [{ ...item, panel: terminal }],
    propViews: { '["pc","short","one"]': { page: 1, read: [1], value: 77 } },
  }
  const migrated = applyPropChanges(previous, 'two', [
    { id: 'short', previous: 'one', panel: { ...terminal, text: '新信\n\n旧信\n\n第二封' } },
  ])
  expect(migrated.propViews['["pc","short","two"]']).toMatchObject({ page: 2, read: [2] })
  expect(migrated.propViews['["pc","short","two"]'].value).toBeUndefined()
  expect(previous.propViews['["pc","short","one"]'].read).toEqual([1])
})
it('falls back to the public transcript when a template is newer', () => {
  const future = {
    ...panel,
    kind: 'html',
    schema: 2,
    script: 'return {}',
    html: '<b>未来脚本</b>',
  } as unknown as PropPanel
  render(<PropCard {...props} item={{ ...item, panel: future }} />)
  expect(screen.getByText('表盖已打开')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '启用本次交互' })).toBeNull()
})
