import { useState } from 'react'
import { LuFolderOpen } from 'react-icons/lu'
import api from '../api'
import { useAuth } from '../context/AuthContext'

export default function OpenFolder({ section }: { section: string }) {
  const [busy, setBusy] = useState(false)
  const admin = useAuth()?.user?.role === 'admin'
  if (
    !admin ||
    !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ||
    !navigator.userAgent.includes('Windows')
  )
    return null
  const label = '在资源管理器中打开'
  async function open() {
    setBusy(true)
    try {
      await api.post('/local/open/' + encodeURIComponent(section), {})
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '无法打开资源目录')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      type="button"
      className="grimoire-toolbar-btn"
      title={label}
      aria-label={label}
      disabled={busy}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 34,
        minWidth: 34,
        padding: '6px 10px',
        borderRadius: 6,
        border: '1px solid var(--border)',
        background: 'var(--bg-card)',
        color: 'var(--text-muted)',
        cursor: 'pointer',
      }}
      onClick={() => void open()}
    >
      <LuFolderOpen size={16} />
    </button>
  )
}
