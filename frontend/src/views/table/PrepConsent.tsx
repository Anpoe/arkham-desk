import { useState } from 'react'
import api from '../../api/client'
import { ghostBtn } from '../../components/characters/characterStyles'
import { useTable } from './store'

const base = '/table/prep-tasks'
export function Consent({
  module,
  targets,
  instruction,
}: {
  module: string
  targets: string[]
  instruction: string
}) {
  const { savedRevision } = useTable()
  const [mode, select] = useState('')
  const [status, setStatus] = useState('')
  const [busy, wait] = useState(false)
  async function authorize() {
    wait(true)
    try {
      await api.post(base + '/edits/proposals/authorize', {
        module,
        targets,
        instruction,
        mode,
        revision: await savedRevision?.(true),
      })
      select('')
      setStatus('已授权本次补充，30 分钟内有效。生成后请在 MCP 修改中核对。')
    } catch (e) {
      setStatus(e instanceof Error ? e.message : '请核对当前版本')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="review-field">
      <label htmlFor="prep-consent">MCP 补充授权</label>
      <select
        id="prep-consent"
        value={mode}
        onChange={(e) => {
          select(e.target.value)
          setStatus('')
        }}
      >
        <option value="">不授权创作</option>
        <option value="performance">仅演出稿</option>
        <option value="adaptation">内容改编</option>
      </select>
      {mode && (
        <button
          style={ghostBtn}
          type="button"
          disabled={
            busy ||
            !instruction ||
            instruction.length > 1500 ||
            !targets.length ||
            targets.length > 80
          }
          onClick={() => void authorize()}
        >
          按整理要求授权 {targets.length} 条 · 一次
        </button>
      )}
      {mode &&
        (!instruction || instruction.length > 1500 || targets.length > 80 || !targets.length) && (
          <span role="alert">请选择 1 至 80 条并填写 1500 字以内的整理要求。</span>
        )}
      {status && <span role="status">{status}</span>}
    </div>
  )
}
