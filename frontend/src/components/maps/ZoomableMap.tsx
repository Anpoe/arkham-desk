import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { LuZoomIn, LuZoomOut, LuX, LuMaximize } from 'react-icons/lu'
import useDialogFocus from '../../hooks/useDialogFocus'
import './mapZoom.css'

type Props = ImgHTMLAttributes<HTMLImageElement> & { fullSrc: string; src: string; alt: string }
export default function ZoomableMap({ fullSrc, ...image }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="map-enlarge"
        aria-haspopup="dialog"
        aria-label={t('maps.vtt.zoomIn') + ' · ' + image.alt}
        onClick={() => setOpen(true)}
      >
        <img {...image} />
      </button>
      {open && (
        <MapZoom src={fullSrc} preview={image.src} alt={image.alt} close={() => setOpen(false)} />
      )}
    </>
  )
}

type Point = { x: number; y: number }
const origin = { x: 0, y: 0 }
const initial = { ...origin, z: 1 }
const clamp = (v: number, bound: number) => Math.max(-bound, Math.min(bound, v))
function gesture(points: Map<number, Point>) {
  const [a, b] = [...points.values()]
  if (!b) return { ...a, d: 0 }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }
}

function MapZoom({
  src,
  preview,
  alt,
  close,
}: {
  src: string
  preview: string
  alt: string
  close: () => void
}) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const points = useRef(new Map<number, Point>())
  const moved = useRef(false)
  const start = useRef(origin)
  const [view, setView] = useState(initial)
  const current = useRef(initial)
  const [ready, setReady] = useState(src === preview)
  const [failed, setFailed] = useState(false)
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  function dismiss() {
    if (closing) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return close()
    setClosing(true)
    timer.current = window.setTimeout(close, 160)
  }
  useDialogFocus(dialog, { onClose: dismiss })
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // The gesture midpoint stays over the same map coordinate as the scale changes.
  function change(scale: number, from: Point = origin, to: Point = from) {
    const el = stage.current,
      map = image.current
    if (!el || !map) return
    const prev = current.current
    const z = Math.min(16, Math.max(1, prev.z * scale))
    const ratio = z / prev.z
    const x = clamp(
      to.x + (prev.x - from.x) * ratio,
      Math.max(0, (map.offsetWidth * z - el.clientWidth) / 2)
    )
    const y = clamp(
      to.y + (prev.y - from.y) * ratio,
      Math.max(0, (map.offsetHeight * z - el.clientHeight) / 2)
    )
    current.current = { z, x, y }
    setView(current.current)
  }
  function point(e: { clientX: number; clientY: number }) {
    const r = stage.current!.getBoundingClientRect()
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }
  }
  useEffect(() => {
    const el = stage.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      change(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), 240) * 0.002), point(e))
    }
    // Pointer events own taps and pans here. Suppress compatibility mouse
    // gestures so a fling cannot consume the next tap on a toolbar button.
    const preventNativeTouch = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault()
    }
    el.addEventListener('touchstart', preventNativeTouch, { passive: false })
    el.addEventListener('wheel', wheel, { passive: false })
    const resize = () => change(1)
    window.addEventListener('resize', resize)
    return () => {
      el.removeEventListener('touchstart', preventNativeTouch)
      el.removeEventListener('wheel', wheel)
      window.removeEventListener('resize', resize)
    }
  }, [])
  const zoomIn = t('maps.vtt.zoomIn'),
    zoomOut = t('maps.vtt.zoomOut'),
    fit = t('maps.vtt.fit')
  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      className={'map-zoom grimoire-dialog-panel' + (closing ? ' is-closing' : '')}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        const arrows: Record<string, Point> = {
          ArrowLeft: { x: 80, y: 0 },
          ArrowRight: { x: -80, y: 0 },
          ArrowUp: { x: 0, y: 80 },
          ArrowDown: { x: 0, y: -80 },
        }
        if (e.key.startsWith('Arrow')) change(1, origin, arrows[e.key])
        else if (e.key === '+' || e.key === '=') change(1.5)
        else if (e.key === '-') change(1 / 1.5)
        else if (e.key === '0') change(0)
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <div
        className="map-zoom-stage"
        ref={stage}
        tabIndex={-1}
        style={{ cursor: view.z === 1 ? 'zoom-in' : 'grab' }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const active = points.current
          if (active.size >= 2) return
          e.currentTarget.focus({ preventScroll: true })
          e.currentTarget.setPointerCapture(e.pointerId)
          const p = point(e)
          if (!active.size) {
            moved.current = false
            start.current = p
          } else moved.current = true
          active.set(e.pointerId, p)
        }}
        onPointerMove={(e) => {
          const active = points.current
          if (!active.has(e.pointerId)) return
          const p = point(e)
          if (!moved.current && Math.hypot(p.x - start.current.x, p.y - start.current.y) < 5) return
          moved.current = true
          const before = gesture(active)
          active.set(e.pointerId, p)
          const after = gesture(active)
          change(before.d ? after.d / before.d : 1, before, after)
        }}
        onLostPointerCapture={(e) => points.current.delete(e.pointerId)}
        onPointerCancel={(e) => {
          moved.current = true
          points.current.delete(e.pointerId)
        }}
        onPointerUp={(e) => {
          if (!points.current.delete(e.pointerId) || moved.current) return
          const p = point(e)
          if (Math.hypot(p.x - start.current.x, p.y - start.current.y) > 5) return
          const r = image.current!.getBoundingClientRect()
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            dismiss()
          else change(current.current.z === 1 ? 2 : 0, p)
        }}
      >
        <img
          ref={image}
          src={ready ? src : preview}
          alt={alt}
          draggable={false}
          onLoad={() => change(1)}
          style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.z})` }}
        />
        {!ready && !failed && (
          <img
            hidden
            src={src}
            alt=""
            onLoad={() => setReady(true)}
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <button className="map-zoom-close" aria-label={t('common.close')} onClick={dismiss}>
        <LuX />
      </button>
      <div className="map-zoom-tools">
        <button
          disabled={view.z <= 1}
          title={zoomOut}
          aria-label={zoomOut}
          onClick={() => change(1 / 1.5)}
        >
          <LuZoomOut />
        </button>
        <output>{Math.round(view.z * 100)}%</output>
        <button
          disabled={view.z >= 16}
          title={zoomIn}
          aria-label={zoomIn}
          onClick={() => change(1.5)}
        >
          <LuZoomIn />
        </button>
        <button title={fit} aria-label={fit} onClick={() => change(0)}>
          <LuMaximize />
        </button>
      </div>
      {failed && (
        <button className="map-zoom-retry" onClick={() => setFailed(false)}>
          {t('maps.detail.loadFailed')} · {t('files.retry')}
        </button>
      )}
    </div>,
    document.body
  )
}
