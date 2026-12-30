import api from '../../api/client'
import { useEffect, useState, type ReactNode } from 'react'
import CharacterDialog from '../../components/characters/CharacterDialog'
import { ghostBtn, goldBtn } from '../../components/characters/characterStyles'

export interface ConfirmOptions {
  title: string
  message: string
  extra?: ReactNode
  confirmLabel?: string
  confirmDisabled?: boolean
  cancelLabel?: string
  danger?: boolean
  checkboxLabel?: string
  checkboxDefault?: boolean
  books?: { id: string; title: string; first?: number; last?: number }[]
  provider?: { branch: string; mcp: boolean; setMcp: (value: boolean) => void }
  onConfirm: (checked: boolean, books: string[], pair?: string) => void
}

export default function TableConfirmDialog({
  options,
  onClose,
}: {
  options: ConfirmOptions | null
  onClose: () => void
}) {
  const [checked, setChecked] = useState(!!options?.checkboxDefault)
  const [selected, select] = useState<string[]>([])
  const provider = options?.provider
  const branch = provider?.mcp ? provider.branch : undefined
  const [pair, setPair] = useState<{ branch: string; id: string; token: string }>()
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!branch) return
    const controller = new AbortController()
    void api.post('/table/host/pair', { branch }, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setPair({ branch, ...(data as { id: string; token: string }) })
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('配对失败，请重新选择连接已有会话。')
    })
    return () => controller.abort()
  }, [branch])
  if (!options) return null
  const active = branch && pair?.branch === branch ? pair : undefined
  const messageLines = options.message
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const hasContextHeader = messageLines.length > 1
  const contextLine = hasContextHeader ? messageLines[0] : ''
  const bodyLines = hasContextHeader ? messageLines.slice(1).join('\n') : options.message
  return (
    <CharacterDialog
      title={options.title}
      maxWidth={480}
      onClose={onClose}
      footer={
        <>
          <button type="button" style={ghostBtn} onClick={onClose}>
            {options.cancelLabel ?? '取消'}
          </button>
          <button
            type="button"
            disabled={options.confirmDisabled || (!!branch && !active)}
            style={
              options.danger
                ? {
                    ...goldBtn,
                    background: 'var(--danger, var(--red))',
                    color: 'var(--on-danger, #fff)',
                  }
                : goldBtn
            }
            onClick={() => {
              const fn = options.onConfirm
              const val = checked
              onClose()
              fn(val, selected.filter(id => options.books?.some(book => book.id === id)), active?.id)
            }}
          >
            {options.confirmLabel ?? '确认'}
          </button>
        </>
      }
    >
      <div className="tcd-body">
        {hasContextHeader && <div className="tcd-context">{contextLine}</div>}
        <p className="tcd-message">{bodyLines}</p>
        {options.extra}
        {provider && (
          <div className="tcd-panel">
            <label className="tcd-field">
              <span>连接方式</span>
              <select
                value={branch ? 'mcp' : 'local'}
                onChange={(event) => {
                  setPair(undefined)
                  setStatus('')
                  provider.setMcp(event.target.value === 'mcp')
                }}
              >
                <option value="local">由程序启动</option>
                <option value="mcp">连接已有会话（MCP）</option>
              </select>
            </label>
            {!branch && <p className="tcd-hint">将使用本机 Codex CLI 的登录账号。</p>}
            {branch && (
              <>
                <p className="tcd-hint">
                  只配对可信的独立主持会话。客户端可能保留模组秘密。请在 10 分钟内确认连接。
                </p>
                {active && (
                  <>
                    <input
                      className="tcd-input"
                      aria-label="MCP 地址"
                      readOnly
                      value={window.location.origin + '/api/table/host/mcp'}
                      onFocus={(event) => event.target.select()}
                    />
                    <div className="tcd-input-row">
                      <input
                        className="tcd-input"
                        aria-label="Bearer 密钥"
                        type="password"
                        autoComplete="off"
                        readOnly
                        style={{ flex: 1 }}
                        value={active.token}
                        onFocus={(event) => event.target.select()}
                      />
                      <button
                        type="button"
                        style={{ ...ghostBtn, whiteSpace: 'nowrap' }}
                        onClick={() => {
                          void Promise.resolve()
                            .then(() => navigator.clipboard.writeText(active.token))
                            .then(() => setStatus('已复制密钥'))
                            .catch(() => setStatus('复制失败，请检查剪贴板权限。'))
                        }}
                      >
                        复制密钥
                      </button>
                    </div>
                  </>
                )}
                {(status || !active) && (
                  <span className="tcd-hint" role="status">
                    {status || '正在生成密钥…'}
                  </span>
                )}
              </>
            )}
          </div>
        )}
        {!!options.books?.length && (
          <fieldset className="tcd-books">
            <legend title="每次连接最多 8 本">
              允许主持检索并读取以下书页片段（{selected.length}/8）
            </legend>
            <div className="tcd-books-list">
              {options.books.map((book) => (
                <label key={book.id} className="tcd-book-row">
                  <input
                    type="checkbox"
                    checked={selected.includes(book.id)}
                    disabled={selected.length >= 8 && !selected.includes(book.id)}
                    onChange={() =>
                      select((ids) =>
                        ids.includes(book.id)
                          ? ids.filter((id) => id !== book.id)
                          : [...ids, book.id]
                      )
                    }
                  />
                  <span style={{ overflowWrap: 'anywhere' }}>
                    {book.title} ·{' '}
                    {book.first || book.last
                      ? `第 ${book.first ?? 1}–${book.last ?? '末'} 页`
                      : '全书'}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {options.checkboxLabel && (
          <label className="tcd-check-row">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{options.checkboxLabel}</span>
          </label>
        )}
      </div>
    </CharacterDialog>
  )
}
