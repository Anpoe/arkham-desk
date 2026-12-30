import { useRef, type ButtonHTMLAttributes } from 'react'

export type FocusPoint = { x: number; y: number }
const clamp = (value: number) => Math.max(0, Math.min(100, value))
const position = (value: string) => clamp(parseFloat(value) || 0)

// object-fit: cover crops only the excess on each axis. A pointer pixel should
// move the illustration by one pixel, regardless of the aspect ratio.
export function crop(img: HTMLImageElement, box: HTMLElement) {
  const w = box.clientWidth
  const h = box.clientHeight
  if (!img.naturalWidth || !img.naturalHeight || !w || !h) return
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
  const dx = Math.max(0, img.naturalWidth * scale - w)
  const dy = Math.max(0, img.naturalHeight * scale - h)
  const [x, y] = img.style.objectPosition.split(' ').map(position)
  // Printed illustrations can start with the paper margins already framed.
  const offset =
    -img.offsetTop +
    (y / 100) * Math.max(0, (w * img.naturalHeight) / img.naturalWidth - img.clientHeight)
  return { dx, dy, x, y: dy > 0.5 ? clamp((100 * offset) / dy) : y }
}

function paint(img: HTMLImageElement, point: FocusPoint) {
  img.style.removeProperty('height')
  img.style.removeProperty('top')
  img.style.objectPosition = point.x + '% ' + point.y + '%'
}

type Drag = {
  id: number
  left: number
  top: number
  original: string
  img: HTMLImageElement
  start: NonNullable<ReturnType<typeof crop>>
  point?: FocusPoint
}

export function useArtPosition(
  save: (p: FocusPoint) => void,
  pick: () => void
): ButtonHTMLAttributes<HTMLButtonElement> {
  const drag = useRef<Drag | null>(null)
  const moved = useRef(false)
  const cancel = () => {
    if (drag.current) drag.current.img.style.cssText = drag.current.original
    drag.current = null
  }
  return {
    onPointerDown(e) {
      if (!e.isPrimary || e.button !== 0) return
      moved.current = false
      const img = e.currentTarget.querySelector('img')
      if (!img) return
      const start = crop(img, e.currentTarget)
      if (!start) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = {
        id: e.pointerId,
        left: e.clientX,
        top: e.clientY,
        original: img.style.cssText,
        img,
        start,
      }
    },
    onPointerMove(e) {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      const mx = e.clientX - d.left
      const my = e.clientY - d.top
      if (!moved.current && Math.hypot(mx, my) < 5) return
      moved.current = true
      const { x, y, dx, dy } = d.start
      d.point = {
        x: dx > 0.5 ? clamp(x - (100 * mx) / dx) : x,
        y: dy > 0.5 ? clamp(y - (100 * my) / dy) : y,
      }
      paint(d.img, d.point)
    },
    onPointerUp(e) {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      drag.current = null
      if (d.point) save(d.point)
      else if (e.pointerType === 'touch') {
        // A browser can suppress the synthetic click after a touch drag.
        // Handle the tap here and ignore any following compatibility click.
        moved.current = true
        e.currentTarget.focus({ preventScroll: true })
        pick()
      }
    },
    onLostPointerCapture: cancel,
    onPointerCancel: cancel,
    onClick(e) {
      if (!moved.current || e.detail === 0) pick()
      moved.current = false
    },
    onKeyDown(e) {
      if (e.key === 'Escape') {
        cancel()
        return
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
      e.stopPropagation()
      e.preventDefault()
      const img = e.currentTarget.querySelector('img')
      if (!img) return
      const start = crop(img, e.currentTarget)
      if (!start) return
      const step = e.shiftKey ? 10 : 2
      const p = {
        x: clamp(start.x + (e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0)),
        y: clamp(start.y + (e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0)),
      }
      paint(img, p)
      save(p)
    },
  }
}
