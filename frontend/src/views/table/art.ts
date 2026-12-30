import { bookPageUrl } from '../../api'
import api from '../../api/client'
import type { Module } from './store'
import { keyOf, type Attachment } from './moduleResources'

export const categories = ['地图', 'NPC立绘', 'CG', '线索', '怪物', '封面', '装饰']

async function loadPageImage(url: string) {
  const image = new Image()
  image.crossOrigin = 'use-credentials'
  image.src = url
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('无法加载此页，请检查 PDF 和页码。'))
  })
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth || image.width
  canvas.height = image.naturalHeight || image.height
  canvas.getContext('2d')!.drawImage(image, 0, 0)
  return canvas
}

export async function renderSheet(file: File | string, n: number, max = 2200) {
  if (typeof file === 'string') {
    const book = (await api.get('/books/' + encodeURIComponent(file))) as {
      page_count?: number | null
      content_token?: string | null
    }
    const count = Math.max(1, book.page_count || 1)
    if (n < 1 || n > count) throw new Error('页码超出范围')
    const url = bookPageUrl(file, n, Math.min(3000, Math.max(200, max)), book.content_token)
    return { canvas: await loadPageImage(url), count }
  }
  const { default: pdf, WASM_URL } = await import('../../lib/pdfjs')
  const task = pdf.getDocument({ data: await file.arrayBuffer(), wasmUrl: WASM_URL })
  try {
    const book = await task.promise
    const page = await book.getPage(n)
    const unit = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({
      scale: Math.min(3, max / Math.max(unit.width, unit.height)),
    })
    const canvas = document.createElement('canvas')
    canvas.width = viewport.width
    canvas.height = viewport.height
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise
    return { canvas, count: book.numPages }
  } finally {
    await task.destroy()
  }
}

export function publish(m: Module, page: number, category: string, asset = '', crop = '') {
  return api.post('/table/media/art', {
    moduleId: m.id,
    title: m.title,
    page,
    category,
    asset,
    crop,
  }) as Promise<Attachment>
}
export async function classify(m: Module, a: Attachment, category: string) {
  if (a.id.startsWith('draft-'))
    return { ...a, category, kind: category === '地图' ? ('map' as const) : ('gallery' as const) }
  if ((category === '地图') === (a.kind === 'map')) return { ...a, category }
  const item = await publish(m, a.page || 1, category === '装饰' ? 'CG' : category, a.id)
  return { ...a, ...item, title: a.title, category, original: a.original || keyOf(a) }
}
export function associate(m: Module, a: Attachment) {
  if (a.entryId || a.unlinked) return a
  const matches = m.entries.filter((e) => e.name === a.suggested)
  const candidates = m.entries.filter(
    (e) =>
      a.page &&
      e.page === a.page &&
      (!e.bookId || e.bookId === a.origin) &&
      (a.category === '地图'
        ? e.kind === '地点'
        : a.category === 'NPC立绘'
          ? e.kind === '人物'
          : a.category === 'CG'
            ? e.kind === '场景'
            : a.category === e.kind)
  )
  const found = matches.length === 1 ? matches[0] : candidates.length === 1 ? candidates[0] : null
  return found ? { ...a, entryId: found.id } : a
}
export async function identify(m: Module, a: Attachment, mode: string, pdf?: File) {
  const local = a.origin?.startsWith('local:')
  const text = (local ? m.source : m.documents?.find((d) => d.id === a.origin)?.text) || ''
  const context =
    (text.split('【第' + a.page + '页】')[1] || '').split('【第')[0].slice(0, 2400) +
    '\n条目：' +
    m.entries
      .map((e) => e.name)
      .join('、')
      .slice(0, 2300)
  const file = local ? (pdf?.name === a.originTitle ? pdf : undefined) : a.origin
  const deep = mode === '深度'
  const pageImage =
    deep && file && a.page
      ? (await renderSheet(file, a.page, 1100)).canvas.toDataURL('image/jpeg', 0.75).split(',')[1]
      : ''
  const result = (await api.post('/table/media/identify', {
    asset: a.id,
    context,
    deep,
    pageImage,
  })) as { category: string; title: string; entry: string }
  const item = await classify(m, a, result.category)
  return associate(m, {
    ...item,
    title: a.manualTitle ? a.title : result.title || a.title,
    suggested: result.entry,
    recognized: mode,
  })
}
