import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LuChevronDown, LuDices, LuX } from 'react-icons/lu'
import api from '../../api/client'
import { stages } from './deskStages'
import TableArt from './TableArt'
import './deskFloat.css'

type Status = { status: string; phase?: keyof typeof stages; detail?: string }
const url = '/table/host/desk'

export default function DeskFloat({ bottom }: { bottom: number }) {
  const navigate = useNavigate()
  const [ticket, ask] = useState('')
  const [pair, bind] = useState('')
  const [status, update] = useState<Status>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [mini, fold] = useState(false)
  const [closing, close] = useState(false)
  useEffect(() => {
    if (busy || closing || error) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        if (!pair) {
          const pending = (await api.post(url + '/pending', {}, { signal })) as {
            ticket: string | null
          }
          if (signal.aborted) return
          ask(pending.ticket || '')
          if (pending.ticket) fold(false)
        } else {
          const next = (await api.post(url, { pair }, { signal })) as Status
          if (signal.aborted) return
          if (next.status !== 'waiting') {
            bind('')
            update(undefined)
            void navigate('/play', { state: { deskPair: pair } })
            return
          }
          update(next)
        }
      } catch (e) {
        if (signal.aborted) return
        if (pair && (e as { status?: number })?.status === 409) {
          bind('')
          update(undefined)
          fold(false)
          return
        }
        if (pair) {
          fail('连接中断，请从 MCP 客户端重新发起。')
          fold(false)
          return
        }
      }
      if (!signal.aborted) timer = setTimeout(() => void poll(), pair ? 150 : 2000)
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [pair, busy, error, closing, navigate])
  async function respond(accept: boolean) {
    setBusy(true)
    try {
      if (accept) {
        const result = (await api.post(url, { ticket, prep_images: true })) as { pair: string }
        bind(result.pair)
        ask('')
        update({ status: 'waiting', phase: 'ready' })
      } else {
        if (pair || !error)
          await api
            .post(url, pair ? { pair, cancel: true } : { ticket, cancel: true })
            .catch((e) => {
              if (e?.status !== 409) throw e
            })
        close(true)
        setTimeout(() => {
          ask('')
          bind('')
          update(undefined)
          fail('')
          close(false)
          fold(false)
        }, 180)
      }
    } catch {
      fail('请求已过期或连接失败，请重新发起。')
    } finally {
      setBusy(false)
    }
  }
  if (!ticket && !pair && !error) return null
  const phase = status?.phase || 'ready'
  const running =
    pair && !['ready', 'searched', 'created', 'workspace_done', 'problem'].includes(phase)
  const title = error ? '连接中断' : ticket ? '允许本机 MCP 连接？' : stages[phase] || '已连接'
  return (
    <aside
      className={'desk-float' + (closing ? ' leaving' : '') + (mini ? ' mini' : '')}
      style={{ bottom: bottom + 16 }}
      aria-label="MCP 本机工作台"
    >
      {mini ? (
        <button onClick={() => fold(false)} aria-label="展开 MCP 工作台">
          <LuDices /> MCP · {running ? '执行中' : '已连接'}
        </button>
      ) : (
        <>
          <TableArt className="desk-etch" />
          <header>
            MCP · 本机工作台
            {pair && !error && (
              <button aria-label="收起 MCP 工作台" onClick={() => fold(true)}>
                <LuChevronDown />
              </button>
            )}
            {!!error && (
              <button aria-label="关闭提示" onClick={() => void respond(false)}>
                <LuX />
              </button>
            )}
          </header>
          <div role={error ? 'alert' : 'status'} aria-atomic="true">
            <strong key={title}>{title}</strong>
            <p>
              {error ||
                (ticket
                  ? '允许此客户端以管理员身份读写资料、管理工作台、读取备团原书页图并发起跑团。备团空闲 10 分钟后断开。'
                  : status?.detail)}
            </p>
          </div>
          {!error && (
            <footer>
              {ticket ? (
                <>
                  <button disabled={busy} onClick={() => void respond(false)}>
                    拒绝
                  </button>
                  <button disabled={busy} onClick={() => void respond(true)}>
                    允许连接
                  </button>
                </>
              ) : (
                <>
                  <span>
                    {running ? '正在执行' : phase === 'problem' ? '需要核对' : '等待指令'}
                  </span>
                  <button disabled={busy} onClick={() => void respond(false)}>
                    断开连接
                  </button>
                </>
              )}
            </footer>
          )}
        </>
      )}
    </aside>
  )
}
