import { useState, useRef } from 'react'
import { LuImages } from 'react-icons/lu'
import api from '../../api/client'
import useExitPresence from '../../hooks/useExitPresence'
import { ghostBtn } from '../../components/characters/characterStyles'
import { useTable, type Module } from './store'

const base = '/table/prep-tasks/images/'
export type Visual = {
  visual_id: string
  visual_service: string
  visual_limit: number
  visual_pixels: number
}
type Scan = {
  minimum_visual_batches: number
  source_id: string
  pages: number
  inspect: number
  ocr: number
  no_text: number[]
}
type Provider = { service: string; endpoint: string; model: string }
export default function ImageSource({
  m,
  doc,
  external,
  service,
  change,
  imported,
}: {
  m: Module
  doc: string
  external: boolean
  service: string
  change: (spec?: Visual) => void
  imported: () => void
}) {
  const { savedRevision, refreshSaved } = useTable()
  const [open, set] = useState(false),
    mounted = useExitPresence(open)
  const [scan, put] = useState<Scan>(),
    [provider, configure] = useState<Provider>()
  const [authorized, done] = useState(false)
  const [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [limit, budget] = useState(20),
    [grant, approve] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  const d = m.documents?.find((a) => a.id === doc)
  const book = doc === '@source' ? m.bookId : d && !d.local ? d.id : undefined
  const [range, pick] = useState(
    d?.selectedPages?.join(',') || (d?.last ? (d.first || 1) + '-' + d.last : '')
  )
  const target = external ? service.trim() : provider?.service
  const spec = {
    visual_id: scan?.source_id || '',
    visual_service: target || '',
    visual_limit: limit,
    visual_pixels: limit * 4000000,
  }
  function clear() {
    approve(false)
    done(false)
    change(undefined)
    put(undefined)
    fail('')
  }
  async function inspect(file?: File) {
    clear()
    wait(true)
    try {
      await savedRevision?.(true)
      const pages = range.trim()
        ? range.split(/[,，]/).flatMap((x) => {
            if (!/^\s*\d+(-\d+)?\s*$/.test(x)) throw Error('请填写页码，例如 1-8,12')
            const [a, b = a] = x.split('-').map(Number)
            if (a < 1 || b < a || b - a >= 500) throw Error('单次最多 500 页')
            return Array.from({ length: b - a + 1 }, (_, i) => a + i)
          })
        : []
      const fields = { module: m.id, document: doc }
      const result = file
        ? await api.upload(base + 'upload', file, { ...fields, pages: JSON.stringify(pages) })
        : await api.post(base + 'book', { ...fields, book_id: book, pages })
      put(result as Scan)
      if (!external) configure((await api.post(base + 'provider', {})) as Provider)
    } catch (e) {
      fail(e instanceof Error ? e.message : '无法预检')
    } finally {
      wait(false)
    }
  }
  async function confirm(importText = false, revoke = false) {
    wait(true)
    try {
      const revision = await savedRevision?.(true)
      const res = (await api.post(base + 'confirm', {
        source_id: spec.visual_id,
        revoke,
        service: importText ? '' : target,
        limit,
        pixels: spec.visual_pixels,
        revision,
      })) as { revision: number }
      if (revoke) {
        done(false)
        approve(false)
        change(undefined)
      } else if (importText) {
        await refreshSaved?.(res.revision)
        imported()
      } else {
        approve(true)
        done(true)
        change(spec)
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '请重试')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        type="button"
        style={ghostBtn}
        aria-expanded={open}
        onClick={() => {
          if (open) clear()
          set(!open)
        }}
      >
        <LuImages />
        图片与扫描页{grant ? ' · 已选择' : ''}
      </button>
      {mounted && (
        <div inert={!open} className="pt-stack prep-delivery" data-open={open}>
          <label className="lb-field">
            PDF 页码
            <input
              disabled={busy}
              value={range}
              onChange={(e) => {
                clear()
                pick(e.target.value)
              }}
              placeholder="全部 · 或 1-8,12"
            />
          </label>
          <div className="pt-row">
            <input
              hidden
              ref={ref}
              type="file"
              accept="application/pdf"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void inspect(f)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              disabled={busy}
              style={ghostBtn}
              onClick={() => ref.current?.click()}
            >
              本机 PDF
            </button>
            {book && (
              <button type="button" disabled={busy} style={ghostBtn} onClick={() => void inspect()}>
                检查书架原件
              </button>
            )}
            {busy && <span role="status">本机处理中…</span>}
          </div>
          {scan && (
            <>
              <dl className="prep-scan-stats" aria-label="本地预检">
                <div>
                  <dt>总页数</dt>
                  <dd>{scan.pages}</dd>
                </div>
                <div>
                  <dt>待识图</dt>
                  <dd>{scan.inspect}</dd>
                </div>
                <div>
                  <dt>OCR</dt>
                  <dd>{scan.ocr}</dd>
                </div>
              </dl>
              {scan.minimum_visual_batches > 0 && (
                <span className="prep-image-cost">
                  首次读图约 {scan.minimum_visual_batches} 组 · 校样和重试另计
                </span>
              )}
              {scan.no_text.length > 0 && (
                <span>
                  无文字页 {scan.no_text.slice(0, 10).join('、')}
                  {scan.no_text.length > 10 ? '…' : ''}
                </span>
              )}
              {!m.source && doc === '@source' && (
                <button
                  type="button"
                  style={ghostBtn}
                  disabled={busy}
                  onClick={() => void confirm(true)}
                >
                  保存识别正文到模组
                </button>
              )}
              {target && (
                <>
                  <label
                    className="lb-field"
                    title="每次可包含多张图片，总像素上限按每次 400 万计算"
                  >
                    图像外发上限（次）
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={limit}
                      onChange={(e) => {
                        budget(+e.target.value)
                        approve(false)
                        change(undefined)
                      }}
                    />
                  </label>
                  <span>
                    所选页像及裁片将发往{' '}
                    {external ? service : provider?.model + ' · ' + provider?.endpoint}
                    ，可能产生费用。
                  </span>
                  <label className="pt-row">
                    <input
                      type="checkbox"
                      checked={grant}
                      disabled={busy || limit < 1 || limit > 500}
                      onChange={(e) => {
                        approve(e.target.checked)
                        change(e.target.checked ? spec : undefined)
                      }}
                    />
                    本次备团允许识图
                  </label>
                  {external && (
                    <button
                      type="button"
                      style={ghostBtn}
                      disabled={busy || (!grant && !authorized)}
                      onClick={() => void confirm(false, authorized)}
                    >
                      {authorized ? '撤销桌面 MCP 未用授权' : '另授权桌面 MCP 创建一次 · 30 分钟'}
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {error && <div role="alert">{error}</div>}
        </div>
      )}
    </>
  )
}
