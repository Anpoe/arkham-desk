import { softwareDie } from './softwareDie'
import { metalDie } from './metalDie'
import {
  Vector3 as V,
  Quaternion as Q,
  Euler,
  BoxGeometry,
  TetrahedronGeometry,
  OctahedronGeometry,
  DodecahedronGeometry,
} from 'three'
import obsidian from './obsidianD20.json'
import seam from './azurite.png?inline'
import sheet from './metalFaces.webp'
import type { Die } from './tableDice'
const palette: Record<number, number> = { 4: 348, 6: 173, 8: 213, 10: 155, 12: 267, 20: 194 }
const cache = new Map<number, ReturnType<typeof build>>()
function build(n: number) {
  const faces: V[][] = []
  if (n === 20) faces.push(...obsidian.map((f) => f.map((p) => new V().fromArray(p))))
  else if (n === 10) {
    // Pentagonal trapezohedron with planar kite faces
    const h = 1.32,
      z = h * Math.tan(Math.PI / 10) ** 2
    const ring = (i: number) =>
      new V(Math.cos((i * Math.PI) / 5), Math.sin((i * Math.PI) / 5), i % 2 ? z : -z)
    for (let i = 0; i < 10; i++)
      faces.push([new V(0, 0, i % 2 ? -h : h), ring(i - 1), ring(i), ring(i + 1)])
  } else {
    const geo =
      n === 4
        ? new TetrahedronGeometry()
        : n === 6
          ? new BoxGeometry()
          : n === 8
            ? new OctahedronGeometry()
            : new DodecahedronGeometry()
    const p = geo.attributes.position
    const planes = new Map<string, V[]>()
    for (let i = 0; i < (geo.index?.count ?? p.count); i += 3) {
      const tri = [0, 1, 2].map((j) =>
        new V().fromBufferAttribute(p, geo.index?.getX(i + j) ?? i + j).normalize()
      )
      const [a, b, c] = tri
      const key = b
        .clone()
        .sub(a)
        .cross(c.clone().sub(a))
        .normalize()
        .toArray()
        .map((x) => Math.round(x * 1000))
        .join()
      const face = planes.get(key) ?? []
      for (const v of tri) if (!face.some((w) => v.distanceTo(w) < 0.001)) face.push(v)
      planes.set(key, face)
    }
    faces.push(...planes.values())
    geo.dispose()
  }
  return faces.map((points) => {
    const center = points.reduce((a, b) => a.add(b), new V()).divideScalar(points.length)
    const normal = points[1]
      .clone()
      .sub(points[0])
      .cross(points[2].clone().sub(points[0]))
      .normalize()
    if (normal.dot(center) < 0) normal.negate()
    const x = points[0].clone().sub(center).normalize(),
      y = normal.clone().cross(x)
    const angle = (v: V) => {
      const d = v.clone().sub(center)
      return Math.atan2(d.dot(y), d.dot(x))
    }
    points.sort((a, b) => angle(a) - angle(b))
    const up = new Q().setFromUnitVectors(normal, new V(0, 0, 1))
    const flat = points[0].clone().sub(center).applyQuaternion(up)
    up.premultiply(
      new Q().setFromAxisAngle(new V(0, 0, 1), -Math.PI / 2 - Math.atan2(flat.y, flat.x))
    )
    return {
      points,
      center,
      normal,
      up,
      right: new V(1, 0, 0).applyQuaternion(up.clone().invert()),
      down: new V(0, 1, 0).applyQuaternion(up.clone().invert()),
    }
  })
}
export function model(n: number) {
  if (!cache.has(n)) cache.set(n, build(n))
  return cache.get(n)!
}
export const bakedDice = new Image()
bakedDice.src = sheet
const sizes = [4, 6, 8, 10, 12, 20]
export function bakedIndex(die: Die, preview: boolean) {
  if (die.tens) return 60 + die.value / 10
  if (die.unit) return 70 + die.value
  if (preview) return 80 + sizes.indexOf(die.sides)
  return sizes.filter((n) => n < die.sides).reduce((a, n) => a + n, die.value - 1)
}
function baked(ctx: CanvasRenderingContext2D, die: Die, r: number, preview: boolean) {
  const index = bakedIndex(die, preview)
  const half = (r * 100) / (die.sides === 10 ? 70 : 88)
  ctx.drawImage(
    bakedDice,
    (index % 10) * 200,
    Math.floor(index / 10) * 200,
    200,
    200,
    -half,
    -half,
    half * 2,
    half * 2
  )
}
export const mineral = new Image()
mineral.src = seam
const textures = new Map<number, HTMLCanvasElement>()
function crystal(key: number) {
  if (!textures.has(key)) {
    const tile = document.createElement('canvas')
    tile.width = 512
    tile.height = 256
    const ctx = tile.getContext('2d')!
    const tint: Record<number, number> = {
      4: -132,
      6: -68,
      8: 37,
      10: -36,
      12: 92,
      20: 0,
      100: -23,
    }
    if (!mineral.complete || !mineral.naturalWidth) {
      ctx.fillStyle = '#364b68'
      ctx.fillRect(0, 0, 512, 256)
      return tile
    }
    ctx.filter = 'hue-rotate(' + tint[key] + 'deg) brightness(1.72) saturate(1.4)'
    ctx.drawImage(mineral, 0, 0)
    textures.set(key, tile)
  }
  return textures.get(key)!
}
export function paint(
  ctx: CanvasRenderingContext2D,
  die: Die,
  r: number,
  spin: number,
  tilt: number,
  lift: number,
  skin: boolean,
  pose?: { q: Q; top: number; yaw: number },
  phase: 'preview' | 'moving' | 'settled' = 'moving'
) {
  if (skin && phase === 'preview' && bakedDice.naturalWidth) {
    baked(ctx, die, r, true)
    return
  }
  const n = die.sides
  const faces = model(n)
  const k = die.tens ? die.value / 10 : die.unit ? die.value : die.value - 1
  const q =
    pose?.q ??
    new Q()
      .setFromEuler(new Euler(tilt + spin, tilt * 0.65 + spin * 0.73, spin * 0.4))
      .multiply(faces[k].up)
  ctx.save()
  ctx.scale(r, r)
  ctx.save()
  ctx.translate(0.12 + lift * 0.18, 0.25 + lift)
  ctx.scale(1 + lift * 0.18, 0.83 + lift * 0.16)
  const shadow = ctx.createRadialGradient(0, 0, 0.2, 0, 0, 1.28)
  shadow.addColorStop(0, 'rgba(0,0,0,' + 0.65 / (1 + lift) + ')')
  shadow.addColorStop(1, 'transparent')
  ctx.fillStyle = shadow
  ctx.fillRect(-1.3, -1.3, 2.6, 2.6)
  ctx.restore()
  if (skin && mineral.naturalWidth) {
    ctx.save()
    ctx.translate(0.22 + lift * 0.26, 0.44 + lift)
    ctx.scale(0.99, 0.78)
    const contact = ctx.createRadialGradient(0, 0, 0.25, 0, 0, 1.2)
    contact.addColorStop(0, 'rgba(0,0,0,' + 0.92 / (1 + lift) + ')')
    contact.addColorStop(0.53, 'rgba(0,0,0,' + 0.49 / (1 + lift) + ')')
    contact.addColorStop(1, 'transparent')
    ctx.fillStyle = contact
    ctx.fillRect(-1.3, -1.3, 2.6, 2.6)
    ctx.restore()
    const stone = crystal(die.tens ? 100 : n)
    const top = pose?.top ?? k,
      yaw = pose?.yaw ?? 0
    if (phase === 'preview' || !metalDie(ctx, die, faces, q, top, k, yaw, stone)) {
      softwareDie(ctx, die, faces, q, top, k, yaw, stone, phase !== 'moving')
    }
    ctx.restore()
    return
  }
  if (skin && phase === 'settled' && bakedDice.naturalWidth) {
    ctx.restore()
    baked(ctx, die, r, false)
    return
  }
  ctx.lineJoin = 'round'
  faces.forEach((face, i) => {
    const normal = face.normal.clone().applyQuaternion(q)
    if (normal.z < 0.001) return
    const light = normal.dot(new V(-0.45, -0.65, 0.6))
    const hue = die.tens ? 33 : palette[n]
    const g = ctx.createLinearGradient(-0.65, -0.85, 0.65, 0.9)
    const l = 15 + light * 14 + normal.z ** 9 * 10
    if (!skin) {
      g.addColorStop(0, `hsl(${hue} 55% ${l + 22}%)`)
      g.addColorStop(0.46, `hsl(${hue} 63% ${l}%)`)
      g.addColorStop(1, `hsl(${hue} 56% ${l * 0.42}%)`)
    }
    if (skin) {
      const mirror = normal.x * 0.57 - normal.y * 0.76
      const base = normal.z > 0.92 ? 46 : Math.max(6, 23 + mirror * 32)
      for (const [t, delta] of [
        [0, 38],
        [0.24, 9],
        [0.44, -3],
        [0.455, -12],
        [0.75, 4],
        [1, 40],
      ]) {
        g.addColorStop(t, 'hsl(45 4% ' + Math.max(4, base + delta) + '%)')
      }
    }
    ctx.beginPath()
    for (const v of face.points) {
      const a = v.clone().applyQuaternion(q)
      ctx.lineTo(a.x, a.y)
    }
    ctx.closePath()
    ctx.fillStyle = g
    ctx.fill()
    ctx.strokeStyle = skin ? '#101113' : '#352619'
    ctx.lineWidth = 0.05
    ctx.stroke()
    ctx.strokeStyle = skin
      ? light > 0
        ? '#e0ddd5'
        : '#838380'
      : light > 0.15
        ? '#ffdfa1'
        : '#bc965e'
    ctx.lineWidth = 0.024
    ctx.stroke()
    const c = face.center.clone().applyQuaternion(q),
      x = face.right.clone().applyQuaternion(q),
      y = face.down.clone().applyQuaternion(q)
    ctx.save()
    ctx.clip()
    ctx.transform(x.x, x.y, y.x, y.y, c.x, c.y)
    const top = pose?.top ?? k
    if (pose && i === top) ctx.rotate(-pose.yaw)
    ctx.scale(0.01, 0.01)
    ctx.font =
      'bold ' + (n === 20 ? 43 : n === 4 || n === 6 ? 70 : die.tens ? 39 : 50) + 'px Georgia,serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const number = (i - top + k + n) % n
    const label = die.tens ? number + '0' : String(die.unit ? number : number + 1)
    ctx.lineWidth = skin ? (i === top ? 3 : 1.7) : 4
    ctx.strokeStyle = skin ? '#eeeadd' : '#171311'
    ctx.strokeText(label, 0, 3)
    ctx.fillStyle = skin ? '#08090c' : normal.z > 0.9 ? '#fff3d1' : '#ddc099'
    ctx.fillText(label, 0, 3)
    if (n >= 9 && ['6', '9'].includes(label)) ctx.fillRect(-9, 23, 18, 2)
    ctx.restore()
  })
  ctx.restore()
}
