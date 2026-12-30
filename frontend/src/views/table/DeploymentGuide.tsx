import { useEffect, useState } from 'react'
import api from '../../api/client'
import type { Schema } from '../../api'
import { normalizeDoc, type RawVttDoc } from '../../components/maps/vtt/useVttDocument'
import { LAYER_STYLE } from '../../components/maps/vtt/tools'
import type { Point } from '../../components/maps/vtt/types'
import { argbToCss } from '../../components/maps/vtt/color'

// GM-only alignment guide. Coordinates stay in the authored grid, including
// fractional offsets. Range rings show distance, not visibility through walls.
export default function DeploymentGuide({ id }: { id: string }) {
  const [meta, set] = useState<Schema<'VttAuthoringResponse'> | null>()
  useEffect(() => {
    let cancelled = false
    api
      .get('/maps/' + encodeURIComponent(id) + '/vtt/authoring')
      .then((value) => {
        if (!cancelled) set(value as Schema<'VttAuthoringResponse'>)
      })
      .catch(() => {
        if (!cancelled) set(null)
      })
    return () => { cancelled = true }
  }, [id])
  const raw = meta?.data as (RawVttDoc & { pixels_per_grid?: number; grid_offset?: Point }) | null
  const px = raw?.pixels_per_grid || meta?.grid?.cell_px
  if (!raw || !px || !meta?.pixel_width || !meta.pixel_height)
    return (
      <span className="map-guide-state" role="status">
        {meta === null ? '读取图层失败，请重新开启' : meta ? '暂无已保存的墙线和光源' : '读取图层…'}
      </span>
    )
  const { x, y } = raw.grid_offset ?? { x: 0, y: 0 }
  const doc = normalizeDoc(raw)
  const lines = (points: Point[]) => points.map((p) => p.x + ',' + p.y).join(' ')
  return (
    <svg
      aria-hidden="true"
      className="map-guide"
      viewBox={[-x / px, -y / px, meta.pixel_width / px, meta.pixel_height / px].join(' ')}
      preserveAspectRatio="none"
    >
      {doc.lights.map((l, i) => (
        <g
          key={i}
          transform={'translate(' + l.position.x + ' ' + l.position.y + ')'}
          stroke={LAYER_STYLE.lights.stroke}
        >
          <circle r={l.range} fill={argbToCss(l.color, 0.19)} strokeDasharray="5 3" />
          <circle r={0.16} fill={argbToCss(l.color)} />
        </g>
      ))}
      {(['line_of_sight', 'objects_line_of_sight'] as const).map((key) =>
        doc[key].map((line, i) => (
          <polyline key={key + i} points={lines(line)} stroke={LAYER_STYLE[key].stroke} />
        ))
      )}
      {doc.portals.map((portal, i) => (
        <polyline
          key={i}
          points={lines(portal.bounds)}
          stroke={LAYER_STYLE.portals.stroke}
          strokeWidth={4}
          strokeDasharray={portal.closed ? undefined : '5 3'}
        />
      ))}
    </svg>
  )
}
