import {
  WebGLRenderer,
  ShaderMaterial,
  PlaneGeometry,
  Mesh,
  Scene,
  OrthographicCamera,
  CanvasTexture,
  Vector3,
  Vector4,
  Matrix3,
  Matrix4,
  Quaternion,
} from 'three'
import fragmentShader from './metalDie.frag?raw'
import type { Die } from './tableDice'
type Faces = ReturnType<typeof import('./dieModel').model>
import { engraving, wearMap } from './dieTextures'
function createStudio() {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true })
  if (!context) return null
  const renderer = new WebGLRenderer({ canvas, context, alpha: true })
  let failed = false
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    failed = true
  })
  canvas.addEventListener('webglcontextrestored', () => {
    failed = false
    verified = false
    uniforms.wear.value.needsUpdate = true
    glyphs.forEach((tex) => {
      tex.needsUpdate = true
    })
    stones.forEach((tex) => {
      tex.needsUpdate = true
    })
  })
  renderer.debug.onShaderError = () => {
    failed = true
  }
  const pixel = new Uint8Array(4)
  let verified = false
  renderer.setSize(224, 224, false)
  const glyphs = new Map<string, CanvasTexture>()
  const stones = new Map<HTMLCanvasElement, CanvasTexture>()
  const scene = new Scene(),
    camera = new OrthographicCamera(-1, 1, 1, -1, 0, 2)
  const planes = Array.from({ length: 20 }, () => new Vector4())
  const vectors = () => Array.from({ length: 20 }, () => new Vector3())
  const axisX = vectors(),
    axisY = vectors(),
    centers = vectors()
  const uniforms = {
    wear: { value: new CanvasTexture(wearMap()) },
    planes: { value: planes },
    axisX: { value: axisX },
    axisY: { value: axisY },
    centers: { value: centers },
    digits: { value: null as CanvasTexture | null },
    ore: { value: null as CanvasTexture | null },
    count: { value: 0 },
    offset: { value: 0 },
    extent: { value: 0 },
    fontScale: { value: 0 },
    band: { value: 0 },
    rounding: { value: 0 },
    vein: { value: new Matrix3() },
  }
  const material = new ShaderMaterial({
    uniforms,
    fragmentShader,
    vertexShader: `
 varying vec2 screen;
 void main(){screen=vec2(position.x,-position.y);gl_Position=vec4(position.xy,0.,1.);}
 `,
  })
  const quad = new Mesh(new PlaneGeometry(2, 2), material)
  quad.frustumCulled = false
  scene.add(quad)
  return (
    ctx: CanvasRenderingContext2D,
    die: Die,
    faces: Faces,
    q: Quaternion,
    top: number,
    k: number,
    yaw: number,
    stone: HTMLCanvasElement
  ) => {
    if (failed || context.isContextLost()) return false
    const n = die.sides,
      key = die.tens ? 'tens' : die.unit ? 'unit' : String(n)
    if (!glyphs.has(key)) {
      const texture = new CanvasTexture(engraving(die))
      texture.flipY = false
      glyphs.set(key, texture)
    }
    if (!stones.has(stone)) {
      const texture = new CanvasTexture(stone)
      texture.flipY = false
      stones.set(stone, texture)
    }
    uniforms.digits.value = glyphs.get(key)!
    uniforms.ore.value = stones.get(stone)!
    uniforms.count.value = n
    uniforms.offset.value = k - top
    uniforms.extent.value = n === 10 ? 1.44 : 1.1
    uniforms.fontScale.value =
      n === 20 ? 0.445 : n === 4 ? 0.74 : n === 6 ? 0.89 : die.tens ? 0.55 : n === 10 ? 0.6 : 0.65
    uniforms.rounding.value = n === 20 ? 0.043 : n === 12 ? 0.067 : 0.098
    uniforms.band.value = n === 20 ? 0.86 : n === 6 ? 1.28 : 1.02
    uniforms.vein.value.setFromMatrix4(
      new Matrix4().makeRotationFromQuaternion(faces[top].up.clone().multiply(q.clone().invert()))
    )
    faces.forEach((face, i) => {
      const normal = face.normal.clone().applyQuaternion(q)
      const rotation =
        i === top && yaw
          ? q.clone().multiply(new Quaternion().setFromAxisAngle(face.normal, -yaw))
          : q
      axisX[i].copy(face.right).applyQuaternion(rotation)
      axisY[i].copy(face.down).applyQuaternion(rotation)
      centers[i].copy(face.center).applyQuaternion(q)
      planes[i].set(normal.x, normal.y, normal.z, normal.dot(centers[i]))
    })
    const resolution =
      ctx.canvas.width === 120
        ? 128
        : Math.min(224, Math.max(96, Math.ceil(ctx.getTransform().a / 24) * 48))
    renderer.setViewport(0, 0, resolution, resolution)
    renderer.render(scene, camera)
    if (failed || context.isContextLost()) return false
    // A linked shader can still produce a transparent frame on some drivers.
    if (!verified) {
      context.readPixels(
        resolution / 2,
        resolution / 2,
        1,
        1,
        context.RGBA,
        context.UNSIGNED_BYTE,
        pixel
      )
      if (pixel[3] !== 255) {
        failed = true
        return false
      }
      verified = true
    }
    const size = uniforms.extent.value
    ctx.drawImage(
      canvas,
      0,
      canvas.height - resolution,
      resolution,
      resolution,
      -size,
      -size,
      size * 2,
      size * 2
    )
    return true
  }
}
let studio: ReturnType<typeof createStudio> | undefined
export function metalDie(...args: Parameters<NonNullable<typeof studio>>) {
  try {
    if (studio === undefined) studio = createStudio()
    return studio?.(...args) ?? false
  } catch {
    studio = null
    return false
  }
}
