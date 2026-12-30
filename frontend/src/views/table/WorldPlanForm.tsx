import { useState } from 'react'
import { type Snapshot, type Write, type Plan, epoch, stamp } from './worldTypes'
import { uid } from './playHelpers'
import Rules from './WorldRules'

export default function PlanForm({
  data,
  initial,
  write,
  close,
}: {
  data: Snapshot
  initial: Plan
  write: Write
  close: () => void
}) {
  const [r, set] = useState(initial)
  const now = epoch(data.origin) + data.minute * 60000
  const [conditional, mode] = useState(initial.status === 'waiting')
  const [after, offset] = useState(initial.at === null ? 60 : Math.max(0, initial.at - data.minute))
  const field = (k: 'title' | 'npc' | 'place', title: string) => (
    <label>
      {title}
      <input
        autoFocus={k === 'title'}
        required={k === 'title'}
        maxLength={80}
        value={r[k]}
        onChange={(e) => set({ ...r, [k]: e.target.value })}
      />
    </label>
  )
  const check = (k: 'public' | 'interrupt' | 'anyOf', label: string) => (
    <label className="pt-row">
      <input
        type="checkbox"
        checked={r[k]}
        onChange={(e) => set({ ...r, [k]: e.target.checked })}
      />
      {label}
    </label>
  )
  return (
    <form
      className="pt-stack fade-in"
      onSubmit={(e) => {
        e.preventDefault()
        void (async () => {
          const { title, needs, cancel, effects, anyOf, place, npc, interrupt } = r
          if (
            await write('plan_event', {
              title,
              needs,
              cancel,
              effects,
              anyOf,
              place,
              npc,
              interrupt,
              public: r.public,
              ref: r.ref || 'evt_' + uid().replaceAll('-', '').slice(0, 32),
              replace: !!r.ref,
              after: conditional ? -1 : after,
              delay: conditional ? r.delay : 0,
              repeat: conditional ? '一次' : r.repeat,
            })
          )
            close()
        })()
      }}
    >
      <div className="wd-grid">
        {field('title', '事件名称')}
        <label>
          触发方式
          <select
            value={conditional ? '条件满足' : '指定时间'}
            onChange={(e) => mode(e.target.value === '条件满足')}
          >
            <option>指定时间</option>
            <option>条件满足</option>
          </select>
        </label>
        {conditional ? (
          <label>
            延迟分钟
            <input
              type="number"
              required
              min={0}
              max={525600}
              value={r.delay}
              onChange={(e) => set({ ...r, delay: Number(e.target.value) })}
            />
          </label>
        ) : (
          <>
            {isFinite(now) ? (
              <label>
                发生时间
                <input
                  required
                  type="datetime-local"
                  min={stamp(now)}
                  value={isFinite(after) ? stamp(now + after * 60000) : ''}
                  onChange={(e) => offset((epoch(e.target.value) - now) / 60000)}
                />
              </label>
            ) : (
              <label>
                多少分钟后
                <input
                  required
                  type="number"
                  min={0}
                  value={after}
                  onChange={(e) => offset(Number(e.target.value))}
                />
              </label>
            )}
            <label>
              重复
              <select value={r.repeat} onChange={(e) => set({ ...r, repeat: e.target.value })}>
                {['一次', '每天', '工作日', '每周', '每月'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      <details open={!!initial.npc || !!initial.place}>
        <summary>人物行程{r.npc ? ' · ' + r.npc : ''}</summary>
        <div className="wd-grid fade-in">
          {field('npc', '行程人物')}
          {field('place', '目的地')}
        </div>
      </details>
      {r.npc && r.place && (
        <div role="status">
          到期将移动 {r.npc} 至 {r.place}
        </div>
      )}
      <div className="pt-row">
        {check('interrupt', '中断行动')}
        {check('public', '公开日程名称与时间')}
        {r.needs.length > 1 && check('anyOf', '任一前置条件满足即可')}
      </div>
      {(['needs', 'cancel', 'effects'] as const).map((k) => (
        <Rules key={k} data={data} type={k} list={r[k]} set={(v) => set({ ...r, [k]: v })} />
      ))}
      {conditional && !r.needs.length && <div role="alert">条件触发需要前置条件</div>}
      <div className="pt-row">
        <button type="submit" disabled={conditional && !r.needs.length}>
          保存日程
        </button>
        <button type="button" onClick={close}>
          返回
        </button>
      </div>
    </form>
  )
}
