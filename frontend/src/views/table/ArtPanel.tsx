import { useEffect, useRef, useState } from 'react'
import { categories, publish, renderSheet } from './art'
import type { Module } from './store'
import { sourcePages, discardArt, keyOf, type Attachment } from './moduleResources'
import Floating from '../../components/Floating'
import { disabledBtn, ghostBtn } from '../../components/characters/characterStyles'

export default function ArtPanel({
  m,
  pdf,
  update,
}: {
  m: Module
  pdf?: File
  update: (a: Attachment[]) => void
}) {
  const assets = m.assets || []
  const [position, setPage] = useState(1)
  const [book, setBook] = useState(pdf ? '' : m.documents?.find((d) => !d.local)?.id || '')
  const pages = sourcePages(m.documents?.find((d) => d.id === book))
  const page = pages ? pages[position - 1] : position
  const file = book || pdf
  const [sheet, setSheet] = useState<{ canvas: HTMLCanvasElement; count: number }>()
  const [box, select] = useState<number[]>()
  const anchor = useRef<number[] | undefined>(undefined)
  const [category, setCategory] = useState('地图')
  const [error, fail] = useState('')
  const [busy, working] = useState(false)
  useEffect(() => {
    let stale = false
    setSheet(undefined)
    select(undefined)
    fail('')
    if (file && page)
      void renderSheet(file, page)
        .then((x) => {
          if (!stale) setSheet(x)
        })
        .catch(() => {
          if (!stale) fail('无法加载此页，请检查 PDF 和页码。')
        })
    return () => {
      stale = true
    }
  }, [file, page])
  async function run(task: () => Promise<Attachment[]>) {
    working(true)
    fail('')
    try {
      update(await task())
    } catch (e) {
      fail(String(e))
    } finally {
      working(false)
    }
  }
  function crop() {
    if (!sheet || !file || !confirm('截图将自动保存到共享素材库，其他有权限的用户可见。')) return
    const src = sheet.canvas
    const [x, y, w, h] = box || [0, 0, 1, 1]
    const out = document.createElement('canvas')
    out.width = w * src.width
    out.height = h * src.height
    if (Math.min(out.width, out.height) < 30) return fail('请框选更大的区域。')

    out.getContext('2d')!.drawImage(src, -x * src.width, -y * src.height)
    void run(async () => {
      const item = await publish(m, page, category, '', out.toDataURL().split(',')[1])
      if (assets.some((a) => a.digest === item.digest || keyOf(a) === keyOf(item))) {
        discardArt([item])
        throw Error('素材已存在')
      }
      select(undefined)
      return [
        ...assets,
        {
          ...item,
          origin: book || 'local:' + pdf?.name,
          originTitle: book ? m.documents?.find((d) => d.id === book)?.title : pdf?.name,
        },
      ]
    })
  }
  const loading = file && !sheet && !error
  return (
    <fieldset disabled={busy} style={{ border: 0, minWidth: 0, padding: 0 }}>
      <Floating
        text={busy ? '提取中…' : loading ? '加载 PDF…' : error}
        busy={busy || !!loading}
        error={!!error}
      />
      {!file ? (
        <p>请重新选择本地 PDF 或关联资料库文件。</p>
      ) : (
        <>
          <div className="row art-toolbar">
            <select
              aria-label="PDF 文件"
              value={book}
              onChange={(e) => {
                setBook(e.target.value)
                setPage(1)
              }}
            >
              {pdf && <option value="">{pdf.name}</option>}
              {m.documents
                ?.filter((d) => !d.local)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
            </select>
            <button
              style={position <= 1 ? disabledBtn : ghostBtn}
              disabled={position <= 1}
              onClick={() => setPage(position - 1)}
            >
              上一页
            </button>
            <input
              aria-label="页码"
              type="number"
              min={1}
              value={position}
              onChange={(e) =>
                setPage(
                  Math.min(
                    pages?.length ?? sheet?.count ?? 1,
                    Math.max(1, Math.floor(Number(e.target.value)))
                  )
                )
              }
            />{' '}
            / {pages?.length ?? sheet?.count ?? '…'} {pages && '原书第 ' + page + ' 页'}
            <button
              style={!sheet || position >= (pages?.length ?? sheet.count) ? disabledBtn : ghostBtn}
              disabled={!sheet || position >= (pages?.length ?? sheet.count)}
              onClick={() => setPage(position + 1)}
            >
              下一页
            </button>
            <select
              aria-label="截图分类"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {categories.slice(0, -1).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <button
              style={!sheet ? disabledBtn : ghostBtn}
              title="在页面拖动框选图片"
              disabled={!sheet}
              onClick={crop}
            >
              {box ? '保存选区' : '保存整页'}
            </button>
          </div>
          {sheet && (
            <div
              className="art-sheet"
              title="拖动框选，单击清除选区"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                const r = e.currentTarget.getBoundingClientRect()
                anchor.current = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
                select(undefined)
              }}
              onPointerMove={(e) => {
                if (!anchor.current) return
                const [x, y] = anchor.current,
                  r = e.currentTarget.getBoundingClientRect()
                const u = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
                  v = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
                select([Math.min(x, u), Math.min(y, v), Math.abs(x - u), Math.abs(y - v)])
              }}
              onLostPointerCapture={() => {
                anchor.current = undefined
              }}
            >
              <div
                ref={(el) => {
                  if (el) el.replaceChildren(sheet.canvas)
                }}
              />
              {box && (
                <i
                  style={{
                    left: box[0] * 100 + '%',
                    top: box[1] * 100 + '%',
                    width: box[2] * 100 + '%',
                    height: box[3] * 100 + '%',
                  }}
                />
              )}
            </div>
          )}
        </>
      )}
    </fieldset>
  )
}
