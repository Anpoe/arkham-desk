import type { ReactNode } from 'react'
import OrderedBlocks from '../../components/characters/OrderedBlocks'
import type { Module } from './store'

export default function ChapterOrder({
  chapters,
  render,
  reorder,
}: {
  chapters: Module[]
  render: (chapter: Module, index: number) => ReactNode
  reorder: (order: string[]) => void
}) {
  return (
    <OrderedBlocks
      className="chapter-sort"
      stored={chapters.map((m) => m.id).join('\n')}
      blocks={chapters.map((chapter, index) => ({
        id: chapter.id,
        key: chapter.id,
        identity: chapter.id,
        content: render(chapter, index),
      }))}
      onWrite={chapters.length > 1 ? (text) => reorder(text.split('\n')) : undefined}
    />
  )
}
