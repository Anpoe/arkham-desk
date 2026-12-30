import { round4 } from './geometry'
import type { Point, Selection, VttDoc } from './types'

export function vertices(doc: VttDoc, { key, index }: Selection): Point[] {
  if (key === 'lights') return doc.lights[index] ? [doc.lights[index].position] : []
  if (key === 'portals') return doc.portals[index]?.bounds ?? []
  return doc[key][index] ?? []
}

// Moving a segment translates the complete shape. Moving a handle only edits that
// vertex, keeping the two representations of a closed wall's seam together.
export function translateFeature(
  doc: VttDoc,
  selection: Selection,
  dx: number,
  dy: number,
  vertex = -1
) {
  const { key, index } = selection
  const points = vertices(doc, selection)
  if (!points.length || (!dx && !dy)) return doc
  const last = points.length - 1
  const closed = last > 1 && points[0].x === points[last].x && points[0].y === points[last].y
  const moved = points.map((pt, i) =>
    vertex === -1 || vertex === i || (closed && [0, last].includes(vertex) && [0, last].includes(i))
      ? { x: round4(pt.x + dx), y: round4(pt.y + dy) }
      : pt
  )
  if (moved.some((pt, i) => i && pt.x === moved[i - 1].x && pt.y === moved[i - 1].y)) return doc
  const next =
    key === 'lights'
      ? { ...doc.lights[index], position: moved[0] }
      : key === 'portals'
        ? { ...doc.portals[index], bounds: moved }
        : moved
  return { ...doc, [key]: doc[key].map((item, i) => (i === index ? next : item)) }
}
