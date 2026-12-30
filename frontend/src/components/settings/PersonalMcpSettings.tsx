import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { client } from '../../api'
import SettingsSection from './SettingsSection'
import { goldBtn } from '../characters/characterStyles'

const url = '/campaigns/hosting/local'
export default function PersonalMcpSettings() {
  const { t } = useTranslation()
  const [status, set] = useState<{ enabled: boolean; available: boolean }>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState(false)
  async function load(enabled?: boolean) {
    wait(true)
    warn(false)
    try {
      if (enabled !== undefined)
        await client.post(url, { query: { enabled } }).catch(() => undefined)
      const fresh = (await client.get(url)) as { enabled: boolean; available: boolean }
      set(fresh)
      if (enabled !== undefined && fresh.enabled !== enabled) warn(true)
    } catch {
      warn(true)
      set(undefined)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  if (status && !status.available) return null
  return (
    <SettingsSection
      id="personal-host"
      title={t('hostConnection.title')}
      description={t('hostConnection.local')}
    >
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        {status && (
          <button
            disabled={busy}
            type="button"
            style={{ ...goldBtn, whiteSpace: 'normal', minHeight: 44 }}
            onClick={() => void load(!status.enabled)}
          >
            {t(status.enabled ? 'hostConnection.stop' : 'hostConnection.start')}
          </button>
        )}
        {status?.enabled && (
          <code style={{ overflowWrap: 'anywhere' }}>{location.origin}/personal-mcp</code>
        )}
        {error && (
          <span role="alert">
            {t('hostConnection.failed')}{' '}
            <button type="button" onClick={() => void load()}>
              {t('hostConnection.reload')}
            </button>
          </span>
        )}
      </div>
    </SettingsSection>
  )
}
