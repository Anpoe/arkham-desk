import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { LuFlipHorizontal, LuRotateCw, LuUndo2 } from 'react-icons/lu'
import { imageSaved } from '../../api/imageVersions'
import api, { mediaUrl } from '../../api'
import useDialogFocus from '../../hooks/useDialogFocus'
import './imageEditor.css'

type Rect = { x: number; y: number; width: number; height: number }
type Props = {
  id: string
  onSave: (result: { id: string; digest: string }) => void
  onClose: () => void
}
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
const fields = { x: '左', y: '上', width: '宽', height: '高' }
export default function ImageEditor({ id, onSave, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; initial: Rect; mode: string; id: number } | null>(
    null
  )
  const [source, setSource] = useState<{ img: HTMLImageElement; revision: string }>()
  const [turns, rotate] = useState(0)
  const [flip, mirror] = useState(false)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [closing, exit] = useState(false)
  const [rect, crop] = useState<Rect>({ x: 0, y: 0, width: 1, height: 1 })
  const draft = id.startsWith('draft-')
  const key = encodeURIComponent(id)
  const url = '/maps/' + key + '/edit'
  const close = () => {
    if (!busy) exit(true)
  }
  useDialogFocus(panel, { onClose: close })
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(
      onClose,
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 150
    )
    return () => clearTimeout(timer)
  }, [closing, onClose])
  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const { revision } = (await api.get(url)) as { revision: string }
        const img = new Image()
        img.src = mediaUrl(draft ? '/table/media/draft/' + key : '/maps/' + key + '/file', {
          revision,
        })
        await img.decode()
        if (alive) {
          setSource({ img, revision })
          crop({ x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight })
        }
      } catch (e) {
        if (alive) fail(e instanceof Error ? e.message : '图片加载失败')
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [url, draft, key])
  const w = (turns % 2 ? source?.img.naturalHeight : source?.img.naturalWidth) || 1
  const h = (turns % 2 ? source?.img.naturalWidth : source?.img.naturalHeight) || 1
  useEffect(() => {
    const c = canvas.current
    if (!c || !source) return
    const scale = Math.min(1, 1800 / Math.max(w, h))
    c.width = Math.max(1, Math.round(w * scale))
    c.height = Math.max(1, Math.round(h * scale))
    const ctx = c.getContext('2d')!
    ctx.scale(c.width / w, c.height / h)
    ctx.translate(w / 2, h / 2)
    ctx.rotate((turns * Math.PI) / 2)
    ctx.scale(flip ? -1 : 1, 1)
    ctx.drawImage(source.img, -source.img.naturalWidth / 2, -source.img.naturalHeight / 2)
  }, [source, w, h, flip, turns])
  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    return {
      x: clamp(Math.round(((e.clientX - box.left) * w) / box.width), 0, w),
      y: clamp(Math.round(((e.clientY - box.top) * h) / box.height), 0, h),
    }
  }
  function updateDrag(e: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (!start || start.id !== e.pointerId) return
    const { initial: r, mode } = start
    const end = point(e)
    const dx = end.x - start.x,
      dy = end.y - start.y
    if (mode === 'draw') {
      if (dx && dy)
        crop({
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          width: Math.abs(dx),
          height: Math.abs(dy),
        })
      return
    }
    if (mode === 'move') {
      crop({ ...r, x: clamp(r.x + dx, 0, w - r.width), y: clamp(r.y + dy, 0, h - r.height) })
      return
    }
    const right = r.x + r.width,
      bottom = r.y + r.height
    const x = mode.includes('w') ? clamp(r.x + dx, 0, right - 1) : r.x
    const y = mode.includes('n') ? clamp(r.y + dy, 0, bottom - 1) : r.y
    crop({
      x,
      y,
      width: (mode.includes('e') ? clamp(right + dx, x + 1, w) : right) - x,
      height: (mode.includes('s') ? clamp(bottom + dy, y + 1, h) : bottom) - y,
    })
  }
  async function save() {
    if (!source || busy || closing) return
    setBusy(true)
    fail('')
    try {
      const result = (await api.post(url, { ...rect, turns, flip, revision: source.revision })) as {
        id: string
        digest: string
      }
      if (!draft) imageSaved(result)
      onSave(result)
      exit(true)
    } catch (e) {
      fail(e instanceof Error ? e.message : '无法保存图片')
      setBusy(false)
    }
  }
  const limits = { x: w - 1, y: h - 1, width: w - rect.x, height: h - rect.y }
  return createPortal(
    <div
      className={'image-edit-backdrop' + (closing ? ' closing' : '')}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget) close()
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="编辑图片"
        ref={panel}
        tabIndex={-1}
        className="image-edit-panel"
      >
        <header>
          <strong>编辑图片</strong>
          <button
            disabled={!source || busy}
            title="顺时针旋转 90°"
            aria-label="顺时针旋转"
            onClick={() => {
              rotate((turns + 1) % 4)
              crop({
                x: h - rect.y - rect.height,
                y: rect.x,
                width: rect.height,
                height: rect.width,
              })
            }}
          >
            <LuRotateCw />
          </button>
          <button
            disabled={!source || busy}
            title="水平翻转"
            aria-label="水平翻转"
            onClick={() => {
              mirror(!flip)
              rotate((4 - turns) % 4)
              crop({ ...rect, x: w - rect.x - rect.width })
            }}
          >
            <LuFlipHorizontal />
          </button>
          <button
            disabled={!source || busy}
            title="重置"
            aria-label="重置"
            onClick={() => {
              rotate(0)
              mirror(false)
              crop({
                x: 0,
                y: 0,
                width: source!.img.naturalWidth,
                height: source!.img.naturalHeight,
              })
            }}
          >
            <LuUndo2 />
          </button>
        </header>
        {source ? (
          <>
            <div className="image-edit-stage">
              <div
                className="image-edit-frame"
                title="拖动框选裁剪区域"
                onPointerDown={(e) => {
                  if (busy || !e.isPrimary || e.button !== 0) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  const hit = document.elementFromPoint(e.clientX, e.clientY)
                  const mode =
                    hit instanceof HTMLElement && e.currentTarget.contains(hit)
                      ? hit.dataset.crop || 'draw'
                      : 'draw'
                  drag.current = { ...point(e), initial: rect, mode, id: e.pointerId }
                }}
                onLostPointerCapture={() => {
                  drag.current = null
                }}
                onPointerMove={updateDrag}
                onPointerUp={updateDrag}
                onPointerCancel={() => {
                  if (drag.current) crop(drag.current.initial)
                  drag.current = null
                }}
              >
                <canvas ref={canvas} aria-label="裁剪预览" />
                <div
                  className="image-edit-selection"
                  data-crop={rect.width === w && rect.height === h ? 'draw' : 'move'}
                  title={
                    rect.width === w && rect.height === h ? '拖动框选裁剪区域' : '拖动移动裁剪框'
                  }
                  style={{
                    left: (rect.x / w) * 100 + '%',
                    top: (rect.y / h) * 100 + '%',
                    width: (rect.width / w) * 100 + '%',
                    height: (rect.height / h) * 100 + '%',
                  }}
                >
                  {['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se'].map((dir) => (
                    <span
                      key={dir}
                      data-crop={dir}
                      title="拖动调整裁剪边界"
                      style={{ cursor: dir + '-resize' }}
                    />
                  ))}
                </div>
              </div>
            </div>
            <div className="image-edit-fields">
              {(Object.keys(fields) as (keyof Rect)[]).map((k) => {
                const min = k === 'x' || k === 'y' ? 0 : 1
                return (
                  <label key={k} title={fields[k] + '（像素）'}>
                    {fields[k]}
                    <input
                      type="number"
                      min={min}
                      max={limits[k]}
                      disabled={busy}
                      value={rect[k]}
                      onChange={(e) => {
                        const next = {
                          ...rect,
                          [k]: clamp(Math.round(Number(e.target.value)), min, limits[k]),
                        }
                        crop({
                          ...next,
                          width: Math.min(next.width, w - next.x),
                          height: Math.min(next.height, h - next.y),
                        })
                      }}
                    />
                  </label>
                )
              })}
            </div>
          </>
        ) : (
          !error && '加载中…'
        )}
        {error && <div role="alert">{error}</div>}
        <footer>
          <span>{draft ? '仅修改当前草稿' : '保存将更新所有引用此图的地方，并备份原图。'}</span>
          <button disabled={busy} onClick={close}>
            取消
          </button>
          <button
            className="save"
            disabled={!source || busy || (!turns && !flip && rect.width === w && rect.height === h)}
            onClick={() => void save()}
          >
            {busy ? '保存中…' : '保存'}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  )
}
