import { useState, useEffect } from 'react'
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu'
import { type Snapshot, type Plan, days, stamp, when } from './worldTypes'
import api from '../../api/client'

export default function Month({
  now,
  data,
  select,
  day,
  update,
}: {
  now: number
  data: Snapshot
  select: (s: string) => void
  day: string
  update: (p: Plan[]) => void
}) {
  const [delta, shift] = useState(0)
  const d = new Date(now)
  const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + delta, 1)
  const date = new Date(month)
  const count = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  const [agenda, load] = useState<Plan[]>([]),
    [error, fail] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fail(false)
    load([])
    update([])
    void api
      .post(
        '/table/world',
        { branch: data.branch, revision: data.revision, month: stamp(month).slice(0, 7) },
        { signal: controller.signal }
      )
      .then((result) => {
        if (controller.signal.aborted) return
        const list = (result as { agenda: Plan[] }).agenda
        if (!list) {
          fail(true)
          return
        }
        load(list)
        update(list)
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true)
      })
    return () => controller.abort()
  }, [month, data.branch, data.revision, update])
  const scheduled = new Set(agenda.map((p) => when(data, p.at).slice(0, 10)))
  return (
    <div className="pt-stack fade-in">
      <div className="pt-row">
        <button
          aria-label="上月"
          onClick={() => {
            select('')
            shift(delta - 1)
          }}
        >
          <LuChevronLeft />
        </button>
        <b>{stamp(month).slice(0, 7)}</b>
        <button
          aria-label="下月"
          onClick={() => {
            select('')
            shift(delta + 1)
          }}
        >
          <LuChevronRight />
        </button>
        <button
          onClick={() => {
            select('')
            shift(0)
          }}
        >
          全部日程
        </button>
      </div>
      {error && <div role="alert">日程加载失败，请重新打开日历。</div>}
      <div className="wd-month" key={delta}>
        {days.split('').map((s) => (
          <span key={s}>{s}</span>
        ))}
        {Array.from({ length: count }, (_, i) => {
          const key = stamp(month + i * 86400000).slice(0, 10)
          return (
            <button
              key={key}
              className={scheduled.has(key) ? 'has-day' : ''}
              aria-label={key + (scheduled.has(key) ? ' 有日程' : '')}
              aria-current={key === stamp(now).slice(0, 10) ? 'date' : undefined}
              aria-pressed={key === day}
              style={!i ? { gridColumnStart: date.getUTCDay() + 1 } : undefined}
              onClick={() => select(day === key ? '' : key)}
            >
              {i + 1}
            </button>
          )
        })}
      </div>
    </div>
  )
}
