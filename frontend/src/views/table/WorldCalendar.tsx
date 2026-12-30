import { useState } from 'react'
import {
  LuAlarmClock,
  LuCalendarDays,
  LuChevronRight,
  LuLockKeyhole,
  LuMoon,
  LuPlus,
  LuRepeat,
  LuTriangleAlert,
} from 'react-icons/lu'
import {
  type Snapshot,
  type Write,
  type Plan,
  blank,
  statuses,
  epoch,
  stamp,
  when,
} from './worldTypes'
import PlanForm from './WorldPlanForm'
import Month from './WorldMonth'

export default function Calendar({
  data,
  write,
  history,
}: {
  data: Snapshot
  write: Write
  history: boolean
}) {
  const [expanded, expand] = useState(''),
    [confirm, ask] = useState('')
  const [draft, edit] = useState<Plan>(),
    [mode, change] = useState(''),
    [day, select] = useState('')
  const [agenda, update] = useState<Plan[]>([])
  const [target, set] = useState(''),
    [hours, rest] = useState(8)
  const now = epoch(data.origin) + data.minute * 60000
  const dated = isFinite(now)
  const advance = async (minutes: number) => {
    if (await write('advance_time', { minutes, start: '' })) {
      change('')
      select('')
    }
  }
  if (draft)
    return <PlanForm data={data} initial={draft} write={write} close={() => edit(undefined)} />
  const list = history
    ? [...data.timeline].reverse()
    : mode === '月历' && day
      ? agenda
          .filter((p) => when(data, p.at).startsWith(day))
          .map((p) => ({ ...data.plans.find((a) => a.ref === p.ref && p.ref), ...p }))
      : data.plans
  return (
    <div className="pt-stack fade-in">
      {!history && (
        <>
          <div className="pt-row wd-today">
            <button
              disabled={!dated && !data.manual}
              onClick={() => {
                change(mode ? '' : dated ? '月历' : '设置日期')
                select('')
              }}
            >
              <LuCalendarDays />
              {dated ? when(data, data.minute) : data.time || '设置日期'}
            </button>
            {data.manual && (
              <button onClick={() => edit(blank)}>
                <LuPlus />
                新增日程
              </button>
            )}
          </div>
          {data.manual && (
            <div className="pt-row wd-quick">
              <button onClick={() => void advance(10)}>+10 分钟</button>
              <button onClick={() => void advance(60)}>+1 小时</button>
              <button
                aria-pressed={mode === '休息'}
                onClick={() => change(mode === '休息' ? '' : '休息')}
              >
                <LuMoon />
                休息
              </button>
              <button
                aria-pressed={mode === '推进至'}
                onClick={() => change(mode ? '' : dated ? '推进至' : '设置日期')}
              >
                {dated ? '推进至' : '设置日期'}
              </button>
            </div>
          )}
          {mode === '月历' ? (
            <Month update={update} data={data} now={now} day={day} select={select} />
          ) : (
            mode && (
              <form
                className="pt-row fade-in"
                onSubmit={(e) => {
                  e.preventDefault()
                  void (async () => {
                    if (mode === '设置日期') {
                      if (await write('set_calendar', { date: target.replace('T', ' ') }))
                        change('')
                    } else if (mode === '休息') await advance(hours * 60)
                    else if (await write('advance_until', { date: target.replace('T', ' ') }))
                      change('')
                  })()
                }}
              >
                {mode === '休息' ? (
                  <label>
                    休息时长（小时）
                    <input
                      type="number"
                      min={1}
                      max={8760}
                      required
                      value={hours}
                      onChange={(e) => rest(Number(e.target.value))}
                    />
                  </label>
                ) : (
                  <input
                    type="datetime-local"
                    required
                    aria-label={mode}
                    min={dated ? stamp(now + 60000) : undefined}
                    value={target}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
                <button type="submit">{mode === '设置日期' ? '确认日期' : '开始推进'}</button>
              </form>
            )
          )}
          {data.stopped && (
            <div className="pt-row" role="alert">
              <LuTriangleAlert />
              已暂停 · {data.stopped}
            </div>
          )}
          {data.appointments?.map((p) => (
            <div className="pt-row" key={p.ref}>
              {when(data, p.at)} · {p.note}
              <button
                onClick={() =>
                  void write('finish_event', {
                    ref: p.ref,
                    action: p.status === 'due' ? 'resolve' : 'cancel',
                    result: '主持已确认',
                  })
                }
              >
                {p.status === 'due' ? '确认完成' : '取消行程'}
              </button>
            </div>
          ))}
        </>
      )}
      {!list.length && <span role="status">{history ? '尚无执行记录' : '暂无日程'}</span>}
      <div className="wd-agenda">
        {list.map((p, i) => {
          const time = when(data, p.at)
          const date = time.slice(0, 13)
          return (
            <div key={p.title + String(p.at) + i}>
              {p.at !== null &&
                dated &&
                (!i || date !== when(data, list[i - 1].at).slice(0, 13)) && <h4>{date}</h4>}
              <div className="wd-event">
                <time>{p.at !== null && dated ? time.slice(-5) : time}</time>
                <div>
                  <div className="pt-row">
                    {!history && data.manual ? (
                      <button
                        className="wd-disclose"
                        aria-expanded={expanded === p.ref}
                        onClick={() => {
                          ask('')
                          expand(expanded === p.ref ? '' : p.ref)
                        }}
                      >
                        <strong>{p.title}</strong>
                        <LuChevronRight />
                      </button>
                    ) : (
                      <strong>{p.title}</strong>
                    )}
                    {p.interrupt && <LuAlarmClock title="中断行动" />}
                    {!p.public && data.manual && <LuLockKeyhole title="主持私有" />}
                    {p.repeat && p.repeat !== '一次' && (
                      <span className="pt-row">
                        <LuRepeat />
                        {p.repeat}
                      </span>
                    )}
                    {p.status !== 'scheduled' && <span>{statuses[p.status]}</span>}
                  </div>
                  {(p.npc || p.place) && (
                    <div>
                      {p.npc}
                      {p.npc && p.place ? ' → ' : ''}
                      {p.place}
                    </div>
                  )}
                  {p.result && p.result !== statuses[p.status] && <div>{p.result}</div>}
                  {!history && data.manual && (
                    <div
                      className="wd-fold"
                      data-open={expanded === p.ref}
                      inert={expanded !== p.ref}
                    >
                      <div className="pt-stack">
                        {(['needs', 'cancel', 'effects'] as const).map((k) =>
                          p[k].map((r, j) => (
                            <div key={k + j}>
                              {k === 'needs'
                                ? p.anyOf
                                  ? '任一'
                                  : '前置'
                                : k === 'cancel'
                                  ? '取消'
                                  : '写入'}{' '}
                              · {r.subject} / {r.view} / {r.slot} {r.op} {r.value}
                            </div>
                          ))
                        )}
                        <div className="pt-row">
                          <button
                            onClick={() => edit(data.plans.find((a) => a.ref === p.ref) || p)}
                          >
                            编辑
                          </button>
                          {confirm === p.ref ? (
                            <>
                              <button
                                onClick={() =>
                                  void write('cancel_plan', {
                                    ref: p.ref,
                                    reason: '主持取消后续日程',
                                  })
                                }
                              >
                                确认取消后续日程
                              </button>
                              <button onClick={() => ask('')}>保留</button>
                            </>
                          ) : (
                            <button onClick={() => ask(p.ref)}>取消后续日程</button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
