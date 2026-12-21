import { render, fireEvent, screen } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import WikiMarkdown from './campaigns/WikiMarkdown'
import TextMarkdown from './TextMarkdown'
import { RecordText } from '../views/table/records/RecordText'
import DetailText from './characters/DetailText'
import { formatSelection } from './MarkdownTools'

const body = '> [!NOTE]- 提示\n> ==线索==\n\n| A | B | C |\n|---|:---:|---:|\n|1||3|'
it('shares callouts, highlighting and column alignment across surfaces', () => {
  for (const element of [
    <WikiMarkdown body={body} />,
    <TextMarkdown text={body} />,
    <RecordText text={body} />,
    <DetailText ownName="" body={body} />,
  ]) {
    const { container: c, unmount } = render(element)
    expect(c.querySelector('details summary')).toHaveTextContent('提示')
    expect(c.querySelector('.md-highlight')).toHaveTextContent('线索')
    expect(c.querySelectorAll('td')[1]).toHaveStyle({ textAlign: 'center' })
    expect(c.querySelectorAll('td')[2]).toHaveStyle({ textAlign: 'right' })
    unmount()
  }
})
it('edits only the chosen task across secret blocks and leaves read-only tasks disabled', () => {
  const change = vi.fn()
  const s = '- [ ] A\n\n||hidden||\n\n- [ ] A'
  const { rerender } = render(<WikiMarkdown body={s} />)
  expect(screen.getAllByRole('checkbox')[0]).toBeDisabled()
  rerender(<WikiMarkdown body={s} onBodyChange={change} />)
  fireEvent.click(screen.getAllByRole('checkbox')[1])
  expect(change).toHaveBeenCalledWith('- [ ] A\n\n||hidden||\n\n- [x] A')
})
it('keeps literal links and resolves footnotes across a secret', () => {
  const { container } = render(
    <WikiMarkdown body={'\x60[[线索]]\x60 注[^1]\n\n||秘密||\n\n[^1]: 详情'} />
  )
  expect(container.querySelector('code')).toHaveTextContent('[[线索]]')
  expect(container.querySelector('[data-footnotes]')).toHaveTextContent('详情')
})
it('emphasizes Chinese inside a sentence', () => {
  const el = document.createElement('textarea')
  el.value = '他受伤了'
  el.setSelectionRange(1, 3)
  const change = vi.fn()
  formatSelection(el, '*', change, true)
  expect(change).toHaveBeenCalledWith('他*受伤*了')
})
