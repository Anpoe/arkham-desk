import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { LuCircleAlert, LuRefreshCw } from 'react-icons/lu'
import api from '../../api/client'
import { signalHostChange } from '../../views/table/hostSignal'
import { ghostBtn } from '../characters/characterStyles'
import { inputStyle } from '../campaigns/campaignEditorShared'

type Branch = { branch: string; title: string }
type Sessions = {
  active: (Branch & { grant: string; busy: boolean })[]
  branches: Branch[]
}

export default function CodexSessions({ campaign }: { campaign?: { id: string; name: string } }) {
  const { t } = useTranslation()
  const [data, set] = useState<Sessions>()
  const [selected, choose] = useState('')
  const [error, warn] = useState(false)
  const [busy, wait] = useState(false)
  const current = useRef(0)
  const id = campaign?.id
  const local = window.location.hostname === '127.0.0.1'
  const load = useCallback(async () => {
    const request = ++current.current
    try {
      const result = (await api.get(
        '/table/host' + (id ? '?campaign=' + encodeURIComponent(id) : '')
      )) as Sessions
      if (request === current.current) {
        set(result)
        warn(false)
      }
    } catch {
      if (request === current.current) warn(true)
    }
  }, [id])
  useEffect(() => {
    if (!local) return
    set(undefined)
    choose('')
    void load()
    const refresh = () => void load()
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
    }
  }, [load, local])
  if (!local || (!data && !error)) return null
  const branches = data?.branches ?? []
  const branch = branches.find((b) => b.branch === selected) ?? branches[0]
  async function revoke(branch: string, grant: string) {
    wait(true)
    try {
      await api.post('/table/host/revoke', { branch, grant })
      signalHostChange()
      await load()
    } catch {
      warn(true)
    } finally {
      wait(false)
    }
  }
  return (
    <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <strong>AI 主持</strong>
        {campaign && branch ? (
          <>
            <select
              style={{ ...inputStyle, minWidth: 0, flex: '1 1 104px', maxWidth: '100%' }}
              aria-label={t('hostConnection.branch')}
              title={branch.title}
              value={branch.branch}
              onChange={(e) => choose(e.target.value)}
            >
              {branches.map((b) => (
                <option value={b.branch} key={b.branch}>
                  {b.title}
                  {branches.some((other) => other !== b && other.title === b.title)
                    ? ' · ' + b.branch.slice(-6)
                    : ''}
                </option>
              ))}
            </select>
            <Link
              style={ghostBtn}
              to={'/play?session=' + encodeURIComponent(branch.branch)}
              state={{ codex: true, hostCampaign: campaign }}
            >
              {t('hostConnection.openGame')}
            </Link>
          </>
        ) : (
          <Link style={ghostBtn} to="/play">
            {t('hostConnection.games')}
          </Link>
        )}
        <button
          type="button"
          style={{ ...ghostBtn, padding: 8, minWidth: 38, minHeight: 38 }}
          title={t('hostConnection.reload')}
          aria-label={t('hostConnection.reload')}
          disabled={busy}
          onClick={() => void load()}
        >
          <LuRefreshCw size={16} />
        </button>
      </div>
      {error && (
        <span
          role="alert"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 13,
            color: 'var(--danger)',
          }}
        >
          <LuCircleAlert size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
          {t('hostConnection.failed')}
        </span>
      )}
      {data?.active.map(({ branch, grant, title, busy: responding }) => (
        <div
          key={grant}
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
        >
          <span style={{ overflowWrap: 'anywhere' }}>
            {title} · {branch.slice(-6)}
          </span>
          <button
            type="button"
            style={ghostBtn}
            disabled={busy}
            onClick={() => void revoke(branch, grant)}
          >
            {t(responding ? 'hostConnection.interruptGame' : 'hostConnection.stopGame')}
          </button>
        </div>
      ))}
    </div>
  )
}
