import { useEffect, useRef, useState } from 'react'
import { resourceThumb } from './ResourcePicker'
import { categories, classify, publish, renderSheet } from './art'
import type { Module } from './store'
import { discardArt, keyOf, type Attachment } from './moduleResources'
import Floating from '../../components/Floating'
import { disabledBtn, ghostBtn } from '../../components/characters/characterStyles'

export default function ArtPanel({
  m,
  pdf,
  preview,
  update,
}: {
  m: Module
  pdf?: File
  preview: boolean
  update: (a: Attachment[]) => void
}) {
  const assets = m.assets || []
  const [page, setPage] = useState(1)
  const [book, setBook] = useState(pdf ? '' : m.documents?.[0]?.id || '')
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
    if (preview && file)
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
  }, [file, page, preview])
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
  const loading = preview && file && !sheet && !error
  return (
    <fieldset disabled={busy} style={{ border: 0, minWidth: 0, padding: 0 }}>
      <Floating
        text={busy ? '提取中…' : loading ? '加载 PDF…' : error}
        busy={busy || !!loading}
        error={!!error}
      />
      {preview ? (
        <>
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
                  {m.documents?.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
                <button
                  style={page <= 1 ? disabledBtn : ghostBtn}
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  上一页
                </button>
                <input
                  aria-label="页码"
                  type="number"
                  min={1}
                  value={page}
                  onChange={(e) => setPage(Math.max(1, Number(e.target.value)))}
                />{' '}
                / {sheet?.count || '…'}
                <button
                  style={!sheet || page >= sheet.count ? disabledBtn : ghostBtn}
                  disabled={!sheet || page >= sheet.count}
                  onClick={() => setPage(page + 1)}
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
                    anchor.current = [
                      (e.clientX - r.left) / r.width,
                      (e.clientY - r.top) / r.height,
                    ]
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
        </>
      ) : (
        <div className="art-grid">
          {!assets.length && <p>尚未提取图片</p>}
          {assets.map((a, i) => {
            function patch(change: Partial<Attachment>) {
              update(assets.map((r, j) => (i === j ? { ...r, ...change } : r)))
            }
            return (
              <section key={keyOf(a)}>
                <img loading="lazy" src={resourceThumb(a)} alt={a.title} />
                <input
                  aria-label="素材名称"
                  value={a.title}
                  onChange={(e) => patch({ title: e.target.value })}
                />
                <select
                  aria-label="分类"
                  value={a.category}
                  onChange={(e) => {
                    const c = e.target.value
                    if (
                      (c === '地图') !== (a.kind === 'map') &&
                      !a.id.startsWith('draft-') &&
                      !confirm('将自动关联对应共享库，原文件保留。')
                    )
                      return
                    void run(async () => {
                      const item = await classify(m, a, c)
                      return assets.map((r, j) => (j === i ? { ...item, recognized: '手动' } : r))
                    })
                  }}
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label="关联条目"
                  value={a.entryId || ''}
                  onChange={(e) => patch({ entryId: e.target.value, public: false })}
                >
                  <option value="">未关联</option>
                  {m.entries.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.kind} · {e.name}
                    </option>
                  ))}
                </select>
                <div className="row art-card-foot">
                  <span>第 {a.page} 页</span>
                  <label title="允许在跑团时自动展示">
                    <input
                      type="checkbox"
                      checked={!!a.public}
                      onChange={(e) => patch({ public: e.target.checked })}
                    />
                    玩家可见
                  </label>
                  <button
                    className="art-remove-btn"
                    title="仅从模组移除，保留库文件"
                    onClick={() => {
                      discardArt([a])
                      update(assets.filter((r) => r !== a))
                    }}
                  >
                    移除
                  </button>
                </div>
              </section>
            )
          })}
        </div>
      )}
    </fieldset>
  )
}
