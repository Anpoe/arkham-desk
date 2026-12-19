import { World, Body, Plane, ConvexPolyhedron, Vec3 } from 'cannon-es'
import { Quaternion, Euler } from 'three'
import { model } from './dieModel'
import type { Die } from './tableDice'

function hull(n: number) {
  const vertices: Vec3[] = []
  const faces = model(n).map((face) =>
    face.points.map((p) => {
      const point = new Vec3(p.x, p.y, p.z)
      const i = vertices.findIndex((v) => v.almostEquals(point))
      return i < 0 ? vertices.push(point) - 1 : i
    })
  )
  return new ConvexPolyhedron({ vertices, faces })
}
export const rate = 90
export function simulate(dice: Die[], w: number, h: number, reduced: boolean) {
  const cols = Math.min(
    dice.length,
    Math.max(1, Math.floor(w / 115)),
    Math.ceil(Math.sqrt((dice.length * w) / h))
  )
  const rows = Math.ceil(dice.length / cols)
  const radius = Math.min(59, w / (cols * 2.9 + 1), h / (rows * 3.6 + 2))
  const width = w / radius,
    height = h / radius
  const world = new World({ gravity: new Vec3(0, 0, -43), allowSleep: true })
  world.defaultContactMaterial.friction = 0.36
  world.defaultContactMaterial.restitution = 0.43
  function wall(x: number, y: number, rx: number, ry: number) {
    const body = new Body({ shape: new Plane(), mass: 0, position: new Vec3(x, y, 0) })
    body.quaternion.setFromEuler(rx, ry, 0)
    world.addBody(body)
  }
  wall(0, 0, 0, 0)
  for (const sign of [-1, 1]) {
    wall(sign * (width / 2 - 0.43), 0, 0, (-sign * Math.PI) / 2)
    wall(0, sign * (height * 0.4 - 0.35), (sign * Math.PI) / 2, 0)
  }
  const bodies = dice.map(({ sides }, i) => {
    const row = Math.floor(i / cols),
      count = Math.min(cols, dice.length - row * cols)
    const x = ((i % cols) - (count - 1) / 2) * 2.75,
      y = (row - (rows - 1) / 2) * 2.75
    const body = new Body({
      mass: 1,
      shape: hull(sides),
      angularDamping: 0.62,
      linearDamping: 0.44,
      position: new Vec3(
        x,
        y + (reduced ? 0 : Math.min(height * 0.21, height * 0.4 - 1.5 - (rows - 1) * 1.375)),
        reduced ? 0 : 3 + Math.random() * 2
      ),
      velocity: new Vec3(
        (Math.random() - 0.5) * 7 - x * 0.6,
        -Math.min(12, height * 0.32) + Math.random() * 2,
        -1
      ),
    })
    body.quaternion.setFromEuler(Math.random() * 6, Math.random() * 6, Math.random() * 6)
    body.angularVelocity.set(
      10 + Math.random() * 11,
      Math.random() * 24 - 12,
      Math.random() * 17 - 8
    )
    world.addBody(body)
    return body
  })
  const snapshot = () =>
    bodies.map(({ position: p, quaternion: q }) => ({
      x: p.x,
      y: p.y,
      z: p.z,
      q: new Quaternion(q.x, q.y, q.z, q.w),
    }))
  const frames = [snapshot()]
  // Simulate first so the upward face can carry the recorded value throughout the throw.
  if (!reduced)
    for (let i = 0; i < rate * 1.8; i++) {
      world.step(1 / rate)
      frames.push(snapshot())
    }
  const landing = frames[frames.length - 1].map(({ x, y, q }, i) => {
    const n = dice[i].sides,
      faces = model(n)
    const highest = faces.map((f) => f.normal.clone().applyQuaternion(q).z)
    const top = highest.indexOf(Math.max(...highest))
    const face = faces[top]
    const axis = face.right.clone().applyQuaternion(q)
    const yaw = Math.atan2(axis.y, axis.x)
    const tilt = n === 4 ? 0.49 : n === 6 ? 0.28 : 0.13
    const rotation = new Quaternion()
      .setFromEuler(new Euler(tilt, tilt * 0.55, yaw))
      .multiply(face.up)
    return { x, y, r: n === 10 ? 1.28 : 1, top, rotation, yaw, rest: face.center.dot(face.normal) }
  })
  // Allow for the final camera tilt and keep every result readable inside the viewport.
  for (let pass = 0; pass < 30; pass++) {
    for (const [i, a] of landing.entries()) {
      for (const b of landing.slice(i + 1)) {
        const dx = a.x - b.x,
          dy = a.y - b.y,
          dist = Math.hypot(dx, dy)
        const overlap = a.r + b.r + 0.05 - dist
        if (overlap <= 0) continue
        const pushX = (dist ? dx / dist : 1) * overlap * 0.5,
          pushY = (dist ? dy / dist : 0) * overlap * 0.5
        a.x += pushX
        a.y += pushY
        b.x -= pushX
        b.y -= pushY
      }
      const boundX = width / 2 - a.r - 0.08,
        boundY = height * 0.41 - a.r
      a.x = Math.min(boundX, Math.max(-boundX, a.x))
      a.y = Math.min(boundY, Math.max(-boundY, a.y))
    }
  }
  return { radius, frames, landing }
}
