import { useEffect, useRef } from 'react'
import { paint } from './dieModel'
import type { Die } from './tableDice'
import { createPortal } from 'react-dom'
export default function Cast({ dice, skin }: { dice: Die[]; skin: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext('2d')
    if (!ctx) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const start = performance.now()
    let frame = 0
    function draw(now: number) {
      if (!ctx) return
      const w = innerWidth,
        h = innerHeight,
        d = Math.min(devicePixelRatio, 2)
      if (canvas.width !== Math.floor(w * d) || canvas.height !== Math.floor(h * d)) {
        canvas.width = w * d
        canvas.height = h * d
      }
      ctx.setTransform(d, 0, 0, d, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const cols = Math.min(dice.length, Math.max(1, Math.floor(w / 118))),
        rows = Math.ceil(dice.length / cols)
      const gap = Math.min(142, w / (cols + 0.4), (h * 0.68) / rows),
        r = gap * 0.365
      dice.forEach((die, i) => {
        const t = reduced ? 1 : Math.min(1, Math.max(0, (now - start - i * 26) / 1250)),
          u = 1 - t
        const row = Math.floor(i / cols),
          count = Math.min(cols, dice.length - row * cols)
        const x = w / 2 + gap * ((i % cols) - (count - 1) / 2 + 0.055 * Math.sin(i * 7))
        const y = h * 0.45 + gap * (row - (rows - 1) / 2 + 0.07 * Math.cos(i * 11))
        const lift = 2.6 * u * u * Math.abs(Math.cos(t * 10))
        ctx.save()
        ctx.translate(x + (i % 2 ? -1 : 1) * w * 0.45 * u * u, y + h * 0.59 * u * u - r * lift)
        paint(
          ctx,
          die,
          r * (1 + lift * 0.09),
          (i % 2 ? -1 : 1) * u * u * (15 + (i % 4)) + 0.12 * Math.sin(t * 29) * u,
          die.sides === 4 ? 0.48 : die.sides === 6 ? 0.27 : 0.09,
          lift,
          skin,
          undefined,
          t === 1 ? 'settled' : 'moving'
        )
        ctx.restore()
      })
      if (!reduced && now - start < 1300 + dice.length * 26) frame = requestAnimationFrame(draw)
    }
    draw(start)
    function resume() {
      cancelAnimationFrame(frame)
      draw(performance.now())
    }
    canvas.addEventListener('contextrestored', resume)
    return () => {
      cancelAnimationFrame(frame)
      canvas.removeEventListener('contextrestored', resume)
    }
  }, [dice, skin])
  return createPortal(<canvas className="pt-cast" aria-hidden ref={ref} />, document.body)
}
