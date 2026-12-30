import { useEffect, useId, useRef } from 'react'
import { LuChevronDown } from 'react-icons/lu'

type Props = {
  remote?: boolean
  provider: 'auto' | 'mcp' | 'local'
  status: string
  checked: number
  connected: boolean
  busy: boolean
  blocked: boolean
  pending: boolean
  check: () => void
  configure: () => void
  pause: () => void
}

export default function HostConnection({ remote, provider, status, checked, connected, busy, blocked,
  pending, check, configure, pause }: Props) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const label = provider === 'local' ? 'AI' : 'MCP'
  useEffect(() => {
    const el = panel.current!
    function place() {
      const box = anchor.current!.getBoundingClientRect()
      const width = el.offsetWidth || Math.min(308, innerWidth - 16)
      el.style.left = Math.max(8, Math.min(innerWidth - width - 8, box.right - width)) + 'px'
      el.style.top = box.bottom + 6 + 'px'
      el.style.maxHeight = Math.max(100, innerHeight - box.bottom - 16) + 'px'
    }
    el.addEventListener('beforetoggle', place)
    window.addEventListener('resize', place)
    return () => {
      el.removeEventListener('beforetoggle', place)
      window.removeEventListener('resize', place)
    }
  }, [])
  function select(action: () => void) {
    panel.current?.hidePopover()
    action()
  }
  return <>
    <button ref={anchor} type="button" popoverTarget={id} className="pt-host-toggle"
      data-ok={connected} aria-label={label + ' ' + status} title="主持连接">
      <span aria-live="polite">{label} {status}</span><LuChevronDown aria-hidden="true" />
    </button>
    <div ref={panel} id={id} popover="auto" role="group" aria-label="主持连接"
      className="pt-root pt-card pt-dice pt-host-panel">
      <div className="pt-row">主持方式<b>{provider === 'auto' ? 'MCP 自动主持' : provider === 'mcp' ? '外部 MCP' : '本机 Codex'}</b></div>
      <div className="pt-row">当前任务<span>{busy ? '正在回应' : pending ? '行动待处理' : connected ? '等待玩家行动' : status}</span></div>
      <div className="pt-row">自动重连<span>{provider === 'auto' ? status.endsWith('已暂停') ? '已暂停' : '已开启' : '需授权'}</span></div>
      <div className="pt-row">上次检查<span>{checked ? new Date(checked).toLocaleTimeString() : '尚未完成'}</span></div>
      <div className="pt-host-actions">
        <button disabled={busy || blocked} onClick={() => select(check)}>{connected ? '检查连接' : remote ? '重新检查' : provider === 'auto' ? '恢复主持' : '重新连接'}</button>
        {!remote && <button disabled={busy || blocked || pending} onClick={() => select(configure)}>切换主持</button>}
        {!remote && connected && <button disabled={busy || pending} onClick={() => select(pause)}>暂停主持</button>}
      </div>
    </div>
  </>
}
