import { useState, type ReactNode } from 'react'
import { LuBookOpen, LuCalendarDays, LuHistory, LuMapPin } from 'react-icons/lu'
import { type Snapshot, type Write } from './worldTypes'
import api from '../../api/client'
import Records from './WorldRecords'
import Calendar from './WorldCalendar'
import { createPortal } from 'react-dom'
import CharacterDialog from '../../components/characters/CharacterDialog'
import './worldDesk.css'

export default function WorldDesk({
  branch,
  revision,
  refresh,
  children,
  disabled,
}: {
  branch: string
  revision: () => Promise<number>
  refresh: (r: number) => Promise<void>
  children: ReactNode
  disabled: boolean
}) {
  const [page, go] = useState('世界记录')
  const [open, show] = useState(false),
    [data, set] = useState<Snapshot>(),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const write: Write = async (action, args) => {
    lock(true)
    fail('')
    try {
      const next = (await api.post('/table/world', {
        branch,
        revision: action ? data?.revision : await revision(),
        generation: data?.generation,
        action,
        args,
      })) as Snapshot
      set({ ...next, branch })
      if (action) await refresh(next.revision)
      return true
    } catch (e) {
      fail(e instanceof Error ? e.message : '无法同步存档，请重新打开。')
      return false
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <button
        aria-label="世界记录与日历"
        title="世界记录与日历"
        className="wd-open"
        disabled={disabled}
        onClick={() => {
          show(true)
          set(undefined)
          void write('', {})
        }}
      >
        <LuMapPin />
        {children}
      </button>
      {open &&
        createPortal(
          <CharacterDialog
            title="战役进程"
            maxWidth={740}
            onClose={busy ? undefined : () => show(false)}
          >
            <div className="pt-root pt-stack wd">
              <fieldset disabled={busy} className="pt-stack">
                {data && (
                  <>
                    <nav className="pt-row wd-nav" aria-label="战役进程">
                      {['世界记录', '日历', '执行历史'].map((v, i) => {
                        const Icon = [LuBookOpen, LuCalendarDays, LuHistory][i]
                        return (
                          <button key={v} aria-pressed={page === v} onClick={() => go(v)}>
                            <Icon />
                            {v}
                          </button>
                        )
                      })}
                    </nav>
                    {page === '世界记录' ? (
                      <Records data={data} write={write} />
                    ) : (
                      <Calendar
                        key={page}
                        history={page === '执行历史'}
                        data={data}
                        write={write}
                      />
                    )}
                  </>
                )}
              </fieldset>
              {busy && <span role="status">同步中…</span>}
              {error && <div role="alert">{error}</div>}
            </div>
          </CharacterDialog>,
          document.body
        )}
    </>
  )
}
