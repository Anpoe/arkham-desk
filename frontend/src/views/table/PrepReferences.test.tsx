import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { it, expect } from 'vitest'
import { PrepReport, SourceButton, sourcePage } from './PrepReferences'
import type { Module } from './store'
const m: Module = {
  id: 'a',
  title: '城堡',
  system: 'coc',
  entries: [
    {
      name: '城堡',
      id: 'castle',
      kind: '地点',
      text: '建筑',
      sources: [
        { page: 1, quote: '山顶' },
        { bookId: 'extra', page: 2 },
      ],
    },
  ],
  source: '【第1页】山顶【第2页】密道',
  documents: [{ id: 'extra', title: '副册', text: '【第2页】钟楼' }],
  prepReport: ['关联合并存在歧义'],
}
it('switches exact document pages and restores keyboard focus', async () => {
  render(
    <MemoryRouter>
      <SourceButton m={m} entry={m.entries[0]} />
    </MemoryRouter>
  )
  const trigger = screen.getByRole('button', { name: /查看原文/ })
  trigger.focus()
  fireEvent.click(trigger)
  expect(screen.getByText('山顶').tagName).toBe('MARK')
  expect(screen.queryByText('密道')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '副册 · 第 2 页' }))
  const image = screen.getByRole('img', { name: 'PDF 第 2 页' })
  expect(image.getAttribute('src')).toContain('/books/extra/page/2')
  fireEvent.click(screen.getByRole('button', { name: '纯文本' }))
  expect(screen.getByText('钟楼')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'PDF 原页' }))
  fireEvent.error(screen.getByRole('img'))
  expect(screen.getByText('钟楼')).toBeTruthy()
  expect(screen.getByRole('status')).toHaveTextContent('加载失败')
  expect(screen.getByRole('link')).toHaveAttribute('href', '/library/book/extra?page=2')
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(trigger).toHaveFocus())
  expect(sourcePage(m, { bookId: 'missing', page: 1 })).toBe('')
})
it('shows saved checks separately from current statistics', () => {
  render(<PrepReport m={{ ...m, prepOriginal: m.entries }} />)
  fireEvent.click(screen.getByText(/备团报告/))
  expect(screen.getByRole('button', { name: /下载整理前原稿/ })).toBeEnabled()
  expect(screen.getByText('关联合并存在歧义')).toBeTruthy()
  expect(screen.getByRole('group', { name: '条目 1' })).toHaveTextContent('1条目')
})

it('opens each page of a renamed pasted module without borrowing a different source', () => {
  const pages = [5, 7, 10]
  const entry = {
    ...m.entries[0],
    sources: pages.map((page) => ({ bookId: '', title: '旧名', page })),
  }
  const renamed = {
    ...m,
    title: '新名',
    source: '【第5页】甲【第7页】乙【第10页】丙',
    entries: [entry],
  }
  render(<SourceButton m={renamed} entry={entry} />)
  fireEvent.click(screen.getByRole('button', { name: /查看原文/ }))
  pages.forEach((page, i) => {
    fireEvent.click(screen.getByRole('button', { name: '旧名 · 第 ' + page + ' 页' }))
    expect(screen.getByText('甲乙丙'[i])).toBeTruthy()
  })
  expect(sourcePage(renamed, { bookId: 'missing', page: 5 })).toBe('')
  expect(sourcePage(renamed, { bookId: '', title: '副册', page: 2 })).toBe('钟楼')
  expect(sourcePage({ ...renamed, localName: '不同文件.pdf' }, entry.sources[0])).toBe('')
})
