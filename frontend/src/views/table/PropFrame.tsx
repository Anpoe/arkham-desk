import DOMPurify from 'dompurify'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PropPanel } from './tableProps'

const attributes = [
  'style',
  'viewBox',
  'd',
  'points',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'fill',
  'stroke',
  'stroke-width',
]
const tags = [
  'article',
  'section',
  'div',
  'span',
  'p',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'h1',
  'h2',
  'h3',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'blockquote',
  'table',
  'tr',
  'td',
  'th',
  'thead',
  'tbody',
  'svg',
  'path',
  'g',
  'rect',
  'line',
  'circle',
  'ellipse',
  'polyline',
  'polygon',
  'text',
]
export function staticPage(source: string, zoom: boolean) {
  if (!DOMPurify.isSupported || source.length > 16000) return ''
  const fragment = DOMPurify.sanitize(source, {
    ALLOWED_TAGS: tags,
    ALLOWED_ATTR: attributes,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  })
  if (!fragment || fragment.querySelectorAll('*').length > 400) return ''
  for (const el of fragment.querySelectorAll('*')) {
    for (const name of ['fill', 'stroke'])
      if (!/^(#[a-f0-9]{3,8}|[a-z]+)$/i.test(el.getAttribute(name) ?? '')) el.removeAttribute(name)
    const inline = el.getAttribute('style')
    if (!inline) continue
    const safe = inline
      .split(';')
      .map((x) => x.trim())
      .filter((x) =>
        /^(?:color|background-color|font-weight|text-align|font-size|font-family|letter-spacing|border|padding|margin)\s*:\s*[#a-z\d .,%_-]{1,56}$/i.test(
          x
        )
      )
    el.setAttribute('style', safe.join(';'))
  }
  const box = document.createElement('div')
  box.append(fragment)
  return (
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><style>body{background:#f3ead4;color:#30261a;overflow-wrap:anywhere;line-height:1.6;padding:10px;font-size:" +
    (zoom ? '24' : '16') +
    'px}svg,table{max-width:100%}pre{white-space:pre-wrap}</style>' +
    box.innerHTML
  )
}
type Result = { value: number; text: string; lines: [number, number, number, number][] }
export default function PropFrame({
  panel,
  value,
  onValue,
  onDraft,
  zoom,
}: {
  panel: PropPanel
  value: number
  onValue: (v: number) => void
  onDraft: (s: string) => void
  zoom: boolean
}) {
  const doc = useMemo(
    () => staticPage(typeof panel.html === 'string' ? panel.html : '', zoom),
    [panel.html, zoom]
  )
  const canvas = useRef<HTMLCanvasElement>(null)
  const running = useRef<Worker | undefined>(undefined)
  const startPoint=useRef<[number,number]>([0,0])
  const timer = useRef<number | undefined>(undefined)
  const [result, show] = useState<Result>()
  const [failed, fail] = useState(false)
  const [waiting, wait] = useState(false)
  function stop() {
    window.clearTimeout(timer.current)
    running.current?.terminate()
    running.current = undefined
  }
  useEffect(() => stop, [])
  function run(type: string, x = 0, y = 0) {
    if (running.current || typeof panel.script !== 'string' || panel.script.length > 4000) return
    function abort() {
      stop()
      fail(true)
      wait(false)
    }
    try {
      const worker = new Worker(new URL('./propScript.worker.ts', import.meta.url), {
        type: 'module',
      })
      running.current = worker
      wait(true)
      timer.current = window.setTimeout(abort, 3000)
      worker.onerror = abort
      worker.onmessage = ({ data }: { data: Result }) => {
        if (worker !== running.current) return
        if (!data) return abort()
        stop()
        wait(false)
        show(data)
        if (data.value !== value) onValue(data.value)
        const ctx = canvas.current?.getContext('2d')
        if (ctx) {
          ctx.clearRect(0, 0, 320, 180)
          ctx.strokeStyle = getComputedStyle(ctx.canvas).color
          ctx.beginPath()
          for (const [a, b, c, d] of data.lines) {
            ctx.moveTo(a, b)
            ctx.lineTo(c, d)
          }
          ctx.stroke()
        }
      }
      worker.postMessage({ script: panel.script, event: { type, x, y, fromX:startPoint.current[0],fromY:startPoint.current[1],value }, value })
    } catch {
      abort()
    }
  }
  return (
    <>
      {doc && panel.html && 'sandbox' in document.createElement('iframe') && (
        <iframe
          title="道具文档"
          className={(panel.html?.length??0)<300&&!zoom?'prop-short-page':undefined}
          tabIndex={-1}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={doc}
        />
      )}
      {failed ? (
        <div
          tabIndex={-1}
          ref={(el) => {
            if (el && document.activeElement === document.body) el.focus()
          }}
          role="alert"
        >
          交互已停止，请使用文字操作。
        </div>
      ) : panel.script ? (
        <>
          <canvas
            hidden={!result}
            width={320}
            height={180}
            ref={canvas}
            aria-label="机关画布"
            onPointerDown={(e) => {
              const r=e.currentTarget.getBoundingClientRect()
              startPoint.current=[Math.round(((e.clientX-r.left)*320)/r.width),Math.round(((e.clientY-r.top)*180)/r.height)]
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerUp={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              run(
                'pointer',
                Math.round(((e.clientX - r.left) * 320) / r.width),
                Math.round(((e.clientY - r.top) * 180) / r.height)
              )
            }}
          />
          <div className="prop-tools">
            <button aria-disabled={waiting} onClick={() => run(result ? 'step' : 'start')}>
              {!result ? '启用本次交互' : '操作机关'}
            </button>
            {result?.text && <button onClick={() => onDraft(result.text)}>填入行动</button>}
          </div>
          {result && <output>{result.text}</output>}
        </>
      ) : null}
    </>
  )
}
