import { useEffect, useRef } from 'react'
import { paint, bakedDice } from './dieModel'
export default function Preview({ n, skin }: { n: number; skin: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')
    if (!ctx) return
    function render() {
      if (!ctx) return
      ctx.setTransform(1, 0, 0, 1, 60, 60)
      ctx.clearRect(-60, -60, 120, 120)
      if (n === 100) {
        ctx.translate(-21, -10)
        paint(ctx, { sides: 10, value: 0, tens: true }, 31, 0, 0.35, 0, skin, undefined, 'preview')
        ctx.translate(44, 24)
        paint(ctx, { sides: 10, value: 7, unit: true }, 30, 0, 0.28, 0, skin, undefined, 'preview')
      } else
        paint(
          ctx,
          { sides: n, value: n },
          49,
          0,
          n === 4 ? 0.58 : 0.34,
          0,
          skin,
          undefined,
          'preview'
        )
    }
    render()
    const canvas = ctx.canvas
    canvas.addEventListener('contextrestored', render)
    if (skin) bakedDice.addEventListener('load', render)
    return () => {
      bakedDice.removeEventListener('load', render)
      canvas.removeEventListener('contextrestored', render)
    }
  }, [n, skin])
  return <canvas aria-hidden ref={ref} width={120} height={120} />
}
