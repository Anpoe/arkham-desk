import { expect, it, vi } from 'vitest'
import api from '../../api/client'
import { linkedResources, archiveMedia, collect, sources, resourceLink } from './moduleResources'
import type { Module } from './store'
const m: Module = {
  id: 'id',
  system: 'coc',
  title: '小镇',
  entries: [],
  resources: [
    { id: 'a', kind: 'book', title: '主书', first: 3, last: 104 },
    { id: 'b', kind: 'book', title: '手册', first: 1, last: 2 },
    { id: 'c', kind: 'map', title: '广场' },
  ],
}
it('keeps the source book for each excerpt and does not treat maps as documents', async () => {
  const docs = [
    { id: 'a', title: '主书', first: 3, last: 104, text: '【第3页】城门' },
    { id: 'b', title: '手册', first: 1, last: 2, text: '【第1页】线索' },
  ]
  const { documents } = await collect(
    { ...m, documents: docs },
    m.resources!,
    vi.fn(),
    new AbortController().signal
  )
  expect(documents).toEqual(docs)
  expect(sources({ ...m, documents }).map((p) => p.bookId)).toEqual(['a', 'b'])
  expect(resourceLink(m.resources![2])).toBe('/maps/c')
})
it('chunks ranges, deduplicates returned artwork, and skips standalone media', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ resources: [{ kind: 'map', id: '1', title: '地图' }], warnings: [] })
  try {
    const save = vi.fn()
    await archiveMedia(m, undefined, vi.fn(), new AbortController().signal, save)
    expect(post.mock.calls.map(([, body]) => body)).toEqual([
      expect.objectContaining({ bookId: 'a', first: 3, last: 102 }),
      expect.objectContaining({ bookId: 'a', first: 103, last: 104 }),
      expect.objectContaining({ bookId: 'b', first: 1, last: 2 }),
    ])
    expect(save.mock.lastCall?.[0]).toHaveLength(1)
  } finally {
    post.mockRestore()
  }
})

it('keeps source books alongside images without duplicating or including local imports', () => {
  const doc = { id: 'book', title: '海湾', first: 16, last: 22, text: '原文' }
  const image = { id: 'img', kind: 'gallery' as const, title: '插画' }
  const module = {
    ...m,
    documents: [doc, { ...doc, id: 'local', local: true }],
    resources: [image],
  }
  const refs = linkedResources(module)
  expect(refs).toMatchObject([{ kind: 'book', id: 'book', first: 16, last: 22 }, image])
  expect(refs[0].pages).toBeUndefined()
  expect(linkedResources({ ...module, resources: refs })).toEqual(refs)
})
