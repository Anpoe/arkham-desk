import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { simulate, rate } from './dicePhysics'
import { paint } from './dieModel'
import type { Die } from './tableDice'

export default function PhysicsCast({ dice, skin }: { dice: Die[]; skin: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext('2d')
    if (!ctx) return
    let w = innerWidth,
      h = innerHeight,
      d = Math.min(devicePixelRatio, 2)
    function syncSize() {
      w = innerWidth
      h = innerHeight
      d = Math.min(devicePixelRatio, 2)
      canvas.width = w * d
      canvas.height = h * d
    }
    syncSize()
    window.addEventListener('resize', syncSize)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const { radius, frames, landing } = simulate(dice, w, h, reduced)
    const start = performance.now()
    let frame = 0
    function draw(now: number) {
      if (!ctx) return
      ctx.setTransform(d, 0, 0, d, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const time = (Math.max(0, now - start) * rate) / 1000
      const index = Math.min(frames.length - 1, Math.floor(time))
      const blend = reduced ? 1 : Math.min(1, Math.max(0, (time - frames.length + 1) / 24))
      const ease = blend * blend * (3 - 2 * blend)
      const poses = frames[index].map((p, i) => {
        const next = frames[index + 1]?.[i] ?? p
        const t = time % 1
        const q = p.q.clone().slerp(next.q, t).slerp(landing[i].rotation, ease)
        return {
          i,
          q,
          x: p.x + (next.x - p.x) * t + ease * (landing[i].x - p.x),
          y: p.y + (next.y - p.y) * t + ease * (landing[i].y - p.y),
          z: Math.max(0, p.z + (next.z - p.z) * t - landing[i].rest) * (1 - ease),
        }
      })
      for (const { i, q, x, y, z } of poses.sort((a, b) => a.z - b.z)) {
        ctx.save()
        const lift = z * 0.42
        ctx.translate(w / 2 + radius * x, h * 0.47 + radius * (y - lift))
        paint(
          ctx,
          dice[i],
          radius * (1 + 0.033 * z),
          0,
          0,
          lift,
          skin,
          { q, ...landing[i] },
          blend === 1 ? 'settled' : 'moving'
        )
        ctx.restore()
      }
      if (blend < 1) frame = requestAnimationFrame(draw)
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
      window.removeEventListener('resize', syncSize)
    }
  }, [dice, skin])
  return createPortal(
    <canvas ref={ref} aria-hidden className="pt-cast pt-physics" />,
    document.body
  )
}
