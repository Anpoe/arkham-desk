import { Matrix3, Matrix4, Quaternion } from 'three'
import { engraving, wearMap } from './dieTextures'
import type { Die } from './tableDice'
type Faces = ReturnType<typeof import('./dieModel').model>

function pixels(canvas: HTMLCanvasElement) {
  return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
}
const digits = new Map<string, Uint8ClampedArray>()
const ores = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>()
let wear: Uint8ClampedArray | undefined
function buffer(size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  return { canvas, ctx, image: ctx.createImageData(size, size) }
}
const buffers = new Map<number, ReturnType<typeof buffer>>()
function clamp(x: number) {
  return Math.max(0, Math.min(1, x))
}
function strip(x: number, width: number) {
  return clamp(1 - Math.abs(x) / width)
}
// The same object-space texture coordinates and engraved digits as the GPU shader.
// Projected depth z/(1-z/6) is linear across each face. Intersecting the
// half-spaces avoids stepping a ray through the solid on every CPU pixel.
export function softwareDie(
  ctx: CanvasRenderingContext2D,
  die: Die,
  faces: Faces,
  q: Quaternion,
  top: number,
  k: number,
  yaw: number,
  stone: HTMLCanvasElement,
  settled: boolean
) {
  const n = die.sides,
    key = die.tens ? 'tens' : die.unit ? 'units' : String(n)
  if (!digits.has(key)) digits.set(key, pixels(engraving(die)))
  if (!ores.has(stone)) ores.set(stone, pixels(stone))
  wear ??= pixels(wearMap())
  const ink = digits.get(key)!,
    ore = ores.get(stone)!
  const size = settled ? 224 : ctx.getTransform().a < 58 ? 96 : 128
  if (!buffers.has(size)) buffers.set(size, buffer(size))
  const out = buffers.get(size)!,
    data = out.image.data
  data.fill(0)
  const extent = n === 10 ? 1.44 : 1.1
  const scale =
    n === 20 ? 0.445 : n === 4 ? 0.74 : n === 6 ? 0.89 : die.tens ? 0.55 : n === 10 ? 0.6 : 0.65
  const band = n === 20 ? 0.86 : n === 6 ? 1.28 : 1.02
  const seam = new Matrix3().setFromMatrix4(
    new Matrix4().makeRotationFromQuaternion(faces[top].up.clone().multiply(q.clone().invert()))
  ).elements
  const planes = faces.map((f, i) => {
    const normal = f.normal.clone().applyQuaternion(q),
      center = f.center.clone().applyQuaternion(q)
    const rot =
      i === top && yaw ? q.clone().multiply(new Quaternion().setFromAxisAngle(f.normal, -yaw)) : q
    const u = f.right.clone().applyQuaternion(rot),
      v = f.down.clone().applyQuaternion(rot)
    const label = (i - top + k + n) % n
    const w = normal.dot(center),
      den = normal.z - w / 6
    return {
      normal,
      center,
      u,
      v,
      w,
      den,
      inv: 1 / (den || 1e-9),
      base: ((label % 5) * 128 + 64 + (Math.floor(label / 5) * 128 + 64) * 640) * 4 + 3,
      sx: 256 + 61 * Math.sin(i),
      sy: 256 + 61 * Math.cos(i),
    }
  })
  const bevel = n === 20 ? 0.045 : n === 12 ? 0.065 : 0.096
  const step = (extent * 2) / size
  for (let row = 0; row < size; row++) {
    const y = (row + 0.5) * step - extent
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5) * step - extent
      let z = 5,
        back = -5,
        hit = 0
      for (let j = 0; j < n; j++) {
        const p = planes[j]
        const depth = (p.w - x * p.normal.x - y * p.normal.y) * p.inv
        if (p.den > 0) {
          if (depth < z) {
            z = depth
            hit = j
          }
        } else if (depth > back) back = depth
        if (z < back) break
      }
      if (z < back) continue
      const factor = 6 / (6 + z),
        px = x * factor,
        py = y * factor,
        pz = z * factor
      const face = planes[hit],
        { normal, center, u, v } = face
      let nx = normal.x,
        ny = normal.y,
        nz = normal.z,
        rim = 0
      for (let j = 0; j < n; j++) {
        if (j === hit) continue
        const other = planes[j],
          a = other.normal
        const dist = other.w - px * a.x - py * a.y - pz * a.z
        if (dist < bevel) {
          const h = 0.5 * (1 - dist / bevel)
          nx += (a.x - nx) * h
          ny += (a.y - ny) * h
          nz += (a.z - nz) * h
          rim = Math.max(rim, h * 2)
        }
      }
      const dx = px - center.x,
        dy = py - center.y,
        dz = pz - center.z
      const s = dx * u.x + dy * u.y + dz * u.z,
        t = dx * v.x + dy * v.y + dz * v.z
      const idx =
        face.base + 4 * (Math.round((s * 128) / scale) + 640 * Math.round((t * 128) / scale))
      const inside = Math.max(Math.abs(s), Math.abs(t)) < scale * 0.48
      const cavity = inside ? ink[idx] / 255 : 0
      const gx = inside ? (ink[idx + 4] - ink[idx - 4]) / 255 : 0,
        gy = inside ? (ink[idx + 2560] - ink[idx - 2560]) / 255 : 0
      nx += gx * u.x + gy * v.x
      ny += gx * u.y + gy * v.y
      nz += gx * u.z + gy * v.z
      const norm = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + 0.000001)
      nx *= norm
      ny *= norm
      nz *= norm
      const dot = 2 * (nz - (x * nx + y * ny) / 6)
      const rx = nx * dot + x / 6,
        ry = ny * dot + y / 6,
        rz = nz * dot - 1
      const horizon = ry + 0.24 * rx
      let light = 0.04 + 0.38 * clamp((0.12 - horizon) / 0.92) + 0.46 * strip(horizon - 0.64, 0.42)
      light +=
        0.93 * strip(horizon + 0.62, 0.2) * clamp(rz + 0.8) +
        0.7 * strip(rx - 0.83, 0.12) * clamp(rz + 0.5) +
        0.94 * strip(rx + 0.88, 0.12)
      light += 0.54 * clamp((rz - 0.45) / 0.54) * (0.68 - 0.45 * horizon)
      light =
        (light / (0.94 + 0.56 * light)) * (0.68 + 0.32 * nz) +
        0.32 * strip(rx + 0.6 * ry - 0.58, 0.065) * clamp((rz - 0.2) / 0.8)
      const wi = 4 * (((face.sx + s * 205) & 511) + 512 * ((face.sy - t * 205) & 511))
      const oxide = clamp((wear[wi] - 96) / 82)
      light =
        light * (1.03 - 0.34 * oxide) +
        0.035 * oxide +
        0.58 * (wear[wi + 1] / 255 - 0.5) +
        0.14 * (wear[wi + 2] / 255 - 0.5)
      const edge = rim * (0.54 + wear[wi + 2] / 255)
      const vx = seam[0] * px + seam[3] * py + seam[6] * pz,
        vy = seam[1] * px + seam[4] * py + seam[7] * pz
      const oy = Math.floor(256 * (0.5 + (vy - 0.34 * vx) / band))
      const oi = 4 * (Math.floor(256 + (vx * 512) / 2.65) + oy * 512)
      const gem = oy >= 0 && oy < 256 ? ore[oi + 3] / 255 : 0
      const sparkle = gem * (0.45 + 0.34 * nz)
      const strength = (1 - 0.89 * gem) * 255
      const gleam = Math.max(0, -gx * 0.55 - gy * 0.82) * 145
      const j = (row * size + col) * 4
      data[j] =
        ((light + 0.23 * edge) * strength + (ore[oi] || 0) * sparkle) * (1 - cavity) +
        6 * cavity +
        gleam
      data[j + 1] =
        ((light * 0.95 + 0.18 * edge) * strength + (ore[oi + 1] || 0) * sparkle) * (1 - cavity) +
        5 * cavity +
        0.8 * gleam
      data[j + 2] =
        ((light * 0.86 + 0.11 * edge) * strength + (ore[oi + 2] || 0) * sparkle) * (1 - cavity) +
        4 * cavity +
        0.54 * gleam
      data[j + 3] = 255
    }
  }
  out.ctx.putImageData(out.image, 0, 0)
  ctx.drawImage(out.canvas, -extent, -extent, extent * 2, extent * 2)
}
