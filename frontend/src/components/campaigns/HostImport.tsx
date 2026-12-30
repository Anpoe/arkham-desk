import { useEffect, useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import api, { type Schema } from '../../api'
import { inputStyle, submitBtn, cancelBtn } from './campaignEditorShared'
import { context, reader } from './HostSources'
type Status = Schema<'ImportStatus'>
const labels = {
  waiting: '文件已存 · 待扫描',
  busy: '扫描忙 · 文件已存',
  indexed: '已收录 · 等待读取',
  open: '可打开',
  missing: '原件缺失或已改变',
}
export function ImportForm({ actor }: { actor: string }) {
  const key = 'arkham:import:' + actor
  const [status, set] = useState<Status>()
  const [busy, wait] = useState(true)
  const [pending, hold] = useState(false)
  const [error, fail] = useState(false)
  const [page, choose] = useState(1)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) body.current?.focus()
  }, [busy, error, pending])
  const ticket = useRef(0)
  async function run(file?: File, scan = false) {
    const n = ++ticket.current
    wait(true)
    fail(false)
    try {
      const ctx = await context()
      if (ctx.actor !== actor || !ctx.writable) throw Error()
      let id = localStorage.getItem(key)
      if (!id && !file) return
      if (!id) {
        id = crypto.randomUUID()
        localStorage.setItem(key, id)
      }
      hold(true)
      const url = '/campaigns/hosting/imports/' + id
      const args = { actor, epoch: ctx.generation }
      if (file)
        await api.upload(url, file, args).catch((e: unknown) => {
          if ((e as { status?: number }).status) throw e
        })
      if (scan) await api.post(url + '/scan?' + new URLSearchParams(args)).catch(() => undefined)
      const state = (await api.get(url)) as Status
      if (n === ticket.current) set(state)
    } catch {
      if (n === ticket.current) fail(true)
    } finally {
      if (n === ticket.current) wait(false)
    }
  }
  useEffect(() => {
    void run()
    const active = ticket.current
    return () => {
      ticket.current = active + 1
    }
  }, [actor]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="hosting-fields" ref={body} tabIndex={-1}>
      {!busy && (!pending || status?.state === 'missing' || (error && !status)) && (
        <label>
          存入书架 · 沿用资料库访问范围
          <input
            style={inputStyle}
            type="file"
            accept=".pdf"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void run(f)
            }}
          />
        </label>
      )}
      {error && <span role="alert">未能核实导入，请重查或重新选择原文件</span>}
      <span role="status">{busy ? '核对中…' : status ? labels[status.state] : ''}</span>
      {!busy && (
        <div className="hosting-actions">
          {status?.book_id && !error && (
            <>
              <input
                aria-label="打开页码"
                type="number"
                min={1}
                value={page}
                style={{ ...inputStyle, width: 85 }}
                onChange={(e) => choose(Math.max(1, Math.floor(Number(e.target.value))))}
              />
              <Link style={submitBtn} to={reader(status.book_id, page)}>
                打开原书
              </Link>
            </>
          )}
          {status && ['waiting', 'indexed'].includes(status.state) && (
            <button style={submitBtn} onClick={() => void run(undefined, true)}>
              扫描资料
            </button>
          )}
          {(pending || error) && (
            <button style={cancelBtn} onClick={() => void run()}>
              重新核对
            </button>
          )}
          {pending && (
            <button
              style={cancelBtn}
              onClick={() => {
                localStorage.removeItem(key)
                hold(false)
                set(undefined)
                fail(false)
              }}
            >
              另一次导入
            </button>
          )}
        </div>
      )}
    </div>
  )
}
