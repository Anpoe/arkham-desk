import { useEffect, useRef, useState } from 'react'
import { LuPhone, LuHourglass, LuEye, LuLamp } from 'react-icons/lu'
export type Cue = {
  kind: 'call' | 'countdown' | 'light' | 'vision'
  label: string
  seconds: number
}

// Only bundled shaders can run. The cue is decorative and never a rules timer.
function glow(canvas: HTMLCanvasElement, vision: boolean) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    failIfMajorPerformanceCaveat: true,
    powerPreference: 'low-power',
  })
  if (!gl) return
  const program = gl.createProgram()
  if (!program) return
  function attach(type: number, source: string) {
    if (!gl) return
    const shader = gl.createShader(type)
    if (!shader) return
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  attach(
    gl.VERTEX_SHADER,
    '#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}'
  )
  attach(
    gl.FRAGMENT_SHADER,
    `#version 300 es
 precision mediump float;
 uniform float t;
 uniform vec3 tint;
 out vec4 color;
 void main(){
   vec2 p=gl_FragCoord.xy/vec2(384.,64.);
   float d=length((p-vec2(.5+.36*sin(t),.55))*vec2(3.,.85));
   float a=.25*exp(-d*2.);
   color=vec4(a*tint,a);
 }`
  )
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return
  }
  gl.useProgram(program)
  gl.uniform3fv(
    gl.getUniformLocation(program, 'tint'),
    vision ? [0.5, 0.74, 0.88] : [1, 0.74, 0.28]
  )
  const time = gl.getUniformLocation(program, 't')
  const timer = window.setInterval(() => {
    gl.uniform1f(time, performance.now() / 1400)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }, 50)
  return () => {
    window.clearInterval(timer)
    gl.deleteProgram(program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
export default function PropEffect({ cue, onSkip }: { cue: Cue; onSkip: () => void }) {
  const [remaining, set] = useState(cue.seconds)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const end = Date.now() + cue.seconds * 1000
    const timer = window.setInterval(() => {
      const left = Math.ceil((end - Date.now()) / 1000)
      set(left)
      if (left <= 0) window.clearInterval(timer)
    }, 500)
    return () => window.clearInterval(timer)
  }, [cue.seconds])
  const visible = remaining > 0
  useEffect(() => {
    const node = canvas.current
    if (!visible || !node || navigator.hardwareConcurrency < 4) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let stop: (() => void) | undefined
    function update() {
      stop?.()
      if (node && !reduced.matches) stop = glow(node, cue.kind === 'vision')
    }
    update()
    reduced.addEventListener('change', update)
    return () => {
      reduced.removeEventListener('change', update)
      stop?.()
    }
  }, [visible, cue.kind])
  if (!visible) return null
  const Icon = { call: LuPhone, countdown: LuHourglass, vision: LuEye, light: LuLamp }[cue.kind]
  return (
    <div className="pt-row prop-effect">
      {['light', 'vision'].includes(cue.kind) && (
        <canvas ref={canvas} width="384" height="64" aria-hidden />
      )}
      <Icon aria-hidden />
      <span>{cue.label}</span>
      {cue.kind === 'countdown' && <time>{remaining} 秒</time>}
      <button onClick={onSkip}>跳过</button>
    </div>
  )
}
