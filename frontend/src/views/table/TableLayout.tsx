import { sharedUpdates } from './story'
import { discardArt, type Attachment } from './moduleResources'
import Floating from '../../components/Floating'
import { useState, useEffect, useRef } from 'react'
import RouteFallback from '../../components/RouteFallback'
import { Outlet } from 'react-router-dom'
import api from '../../api/client'
import {
  bindSettings,
  type Table,
  type Library,
  type Session,
  type Module,
  type Settings,
} from './store'

type Change = {
  chapters?: Module[]
  cleanup?: boolean
  kind: 'modules' | 'sessions' | 'settings'
  id: string
  value: Module | Session | Settings | null
}
export default function TableLayout() {
  const [library, setLibrary] = useState<Library>()
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [alertText, setAlertText] = useState('')
  const [pending, setPending] = useState(false)
  const queue = useRef<Change[]>([])
  const timer = useRef<number | undefined>(undefined)
  const saving = useRef(false)
  const revision = useRef(0)

  async function loadLibrary() {
    setError('')
    setConflict(false)
    try {
      const lib = (await api.get('/table/library')) as Library
      queue.current = []
      revision.current = lib.revision
      setLibrary(lib)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  useEffect(() => {
    const changes = queue.current
    let live = true
    api
      .get('/table/library')
      .then((data) => {
        if (!live) return
        const lib = data as Library
        revision.current = lib.revision
        setLibrary(lib)
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e))
      })
    function warn(e: BeforeUnloadEvent) {
      if (queue.current.length) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      if (changes.length) void flush()
      window.clearTimeout(timer.current)
      live = false
      window.removeEventListener('beforeunload', warn)
    }
  }, [])
  async function flush() {
    if (saving.current) return
    saving.current = true
    setError('')
    setConflict(false)
    setPending(true)
    try {
      while (queue.current.length) {
        const saved = (await api.put('/table/library', {
          ...queue.current[0],
          revision: revision.current,
        })) as { revision: number; art?: Record<string, Attachment> }
        const art = saved.art
        if (art && Object.keys(art).length) {
          const resolve = (m: Module) =>
            m.assets
              ? { ...m, assets: m.assets.map((a) => (art[a.id] ? { ...a, ...art[a.id] } : a)) }
              : m
          setLibrary((prev) => (prev ? { ...prev, modules: prev.modules.map(resolve) } : prev))
          for (const next of queue.current.slice(1))
            if (next.kind === 'modules' && next.value) next.value = resolve(next.value as Module)
          discardArt(((queue.current[0].value as Module)?.assets || []).filter((a) => art[a.id]))
        }
        revision.current = saved.revision
        queue.current.shift()
      }
    } catch (e) {
      const status = (e as { status?: number } | null)?.status
      const msg = e instanceof Error ? e.message : String(e)
      setConflict(status === 409 || msg.includes('其他窗口已更新'))
      setError(msg)
    } finally {
      saving.current = false
      setPending(false)
    }
  }
  function change(c: Change): boolean {
    if (c.kind === 'modules' && !c.value && library?.sessions.some((s) => s.moduleId === c.id)) {
      setAlertText('此模组仍有关联存档，请先在 AI 带团中删除或转移关联存档。')
      return false
    }
    setLibrary((prev) => {
      if (!prev) return prev
      if (c.kind === 'settings')
        return {
          ...prev,
          settings: c.value as Settings,
          modules: c.chapters ? [...c.chapters, ...prev.modules] : prev.modules,
        }
      const rest = prev[c.kind].filter((v) => v.id !== c.id)
      return { ...prev, [c.kind]: c.value ? [c.value, ...rest] : rest }
    })
    // Shared edits alternate between several modules on every keystroke.
    // Coalesce pending writes without crossing a delete, session or in-flight request.
    const pending = queue.current
    for (let i = pending.length - 1; i >= (saving.current ? 1 : 0); i--) {
      const prior = pending[i]
      if (prior.chapters || c.chapters || !c.value || !prior.value || prior.kind !== c.kind) break
      if (prior.id === c.id) {
        pending.splice(i, 1)
        break
      }
      if (c.kind !== 'modules' || !(c.value as Module).storyId) break
    }
    pending.push(c)
    window.clearTimeout(timer.current)
    if (
      !c.value ||
      c.kind === 'sessions' ||
      (c.kind === 'modules' && (c.value as Module).prep) ||
      (c.kind === 'modules' && (c.value as Module).assets?.some((a) => a.id.startsWith('draft-')))
    )
      void flush()
    else timer.current = window.setTimeout(() => void flush(), 450)
    return true
  }
  const btnStyle = {
    padding: '5px 12px',
    borderRadius: 6,
    border: '1px solid var(--border)',
    background: 'var(--bg-surface)',
    color: 'var(--text)',
    fontSize: 13,
    cursor: 'pointer',
  } as const
  const notice = error ? (
    <div
      role="alert"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 10,
        padding: '10px 16px',
        background: 'color-mix(in srgb, var(--red) 12%, var(--bg-card))',
        borderBottom: '1px solid color-mix(in srgb, var(--red) 45%, var(--border))',
        color: 'var(--text)',
        fontSize: 13,
      }}
    >
      <span style={{ flex: '1 1 240px' }}>
        <strong style={{ color: 'var(--red)' }}>{library ? '同步受阻' : '加载失败'}</strong> ·{' '}
        {error}
      </span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {conflict ? (
          <button
            style={{ ...btnStyle, borderColor: 'var(--gold)', color: 'var(--gold)' }}
            onClick={() => void loadLibrary()}
          >
            拉取最新版本
          </button>
        ) : (
          <button style={btnStyle} onClick={() => (library ? void flush() : void loadLibrary())}>
            重试
          </button>
        )}
        {library && (
          <button
            style={btnStyle}
            onClick={() => {
              const a = document.createElement('a')
              a.href = URL.createObjectURL(
                new Blob([JSON.stringify(library, null, 2)], { type: 'application/json' })
              )
              a.download = '跑团备份.json'
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 1000)
            }}
          >
            导出本地副本
          </button>
        )}
      </div>
    </div>
  ) : null
  if (!library) return notice ?? <RouteFallback />
  const table: Table = {
    ...library,
    modules: library.modules.map((m) => bindSettings(m, library.settings)),
    saveModule: (value, options) => {
      const story = library.settings.stories?.find((s) => s.id === value.storyId)
      const campaign = story?.campaign
      if (
        story &&
        campaign &&
        !story.order?.includes(value.id) &&
        !library.modules.some((m) => m.id === value.id)
      ) {
        change({
          kind: 'settings',
          id: 'preferences',
          value: {
            ...library.settings,
            stories: library.settings.stories?.map((s) =>
              s === story ? { ...s, order: [...(s.order ?? []), value.id] } : s
            ),
          },
        })
      }
      for (const peer of sharedUpdates(library.modules, value, campaign))
        change({ kind: 'modules', id: peer.id, value: peer })
      change({
        kind: 'modules',
        id: value.id,
        value: options?.preserveEditedAt ? value : { ...value, editedAt: Date.now() },
      })
    },
    saveSession: (value) => change({ kind: 'sessions', id: value.id, value }),
    deleteModule: (id, cleanup) => change({ cleanup, kind: 'modules', id, value: null }),
    deleteSession: (id) => change({ kind: 'sessions', id, value: null }),
    saveSettings: (value, chapters) =>
      change({ kind: 'settings', id: 'preferences', value, chapters }),
  }
  return (
    <>
      {notice}
      <Floating text={alertText} error onDismiss={() => setAlertText('')} />
      {pending && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            right: 16,
            bottom: 16,
            zIndex: 90,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 12px',
            borderRadius: 999,
            border: '1px solid var(--border)',
            background: 'var(--bg-card)',
            color: 'var(--text-dim)',
            fontSize: 12,
            boxShadow: 'var(--shadow)',
            pointerEvents: 'none',
          }}
        >
          <span className="table-spin" style={{ width: 12, height: 12 }} />
          同步中…
        </div>
      )}
      <Outlet context={table} />
    </>
  )
}
