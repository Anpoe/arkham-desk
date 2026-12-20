import { useRef, useState, useEffect, useLayoutEffect } from 'react'
import { LuSparkles } from 'react-icons/lu'
import api from '../../api/client'
import { goldBtn } from '../../components/characters/characterStyles'
import type { Module, Session } from './store'
import type { Story } from './story'
import { statusOf } from './campaign'
export default function Memory({
  members,
  story,
  sessions,
  save,
}: {
  members: Module[]
  story: Story
  sessions: Session[]
  save: (m: Module) => void
}) {
  const [id, select] = useState(members.find((m) => statusOf(m) === '进行中')?.id ?? members[0]?.id)
  const [session, choose] = useState('')
  const [draft, setDraft] = useState<{ log?: string; advice: string }>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const controls = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (document.activeElement !== document.body) return
    const panel = controls.current?.parentElement
    const target = panel?.querySelector<HTMLElement>(
      busy ? '[role=status]' : draft ? 'textarea' : 'select'
    )
    target?.focus({ preventScroll: true })
  }, [busy, draft])
  useEffect(() => () => request.current?.abort(), [])
  const m = members.find((x) => x.id === id)
  if (!m) return <div className="prep-empty">暂无章节</div>
  const records = sessions.filter((s) => s.moduleId === id)
  const record = records.find((s) => s.id === session) ?? records[0]
  const history = members
    .filter((x) => x.campaignLog)
    .map((x) => x.title + ' · ' + x.campaignLog)
    .join('\n')
  async function summarize(target: Module, predict = false) {
    if (
      (!predict && !record) ||
      !confirm(
        predict
          ? '将发送本章摘要、条目和原文片段（最多 6 万字）、战役概览与已确认进度给备团模型，可能计费。'
          : '将发送所选存档最近 6 万字的对话、战役概览与已确认进度给备团模型，可能计费。'
      )
    )
      return
    const ctrl = new AbortController()
    request.current = ctrl
    setBusy(true)
    fail('')
    try {
      const text = predict
        ? [
            ...(target.chapterIndex?.map((o) => o.summary) ?? []),
            ...target.entries.map((e) =>
              [e.kind, e.name, e.identity, e.goal, e.text].filter(Boolean).join(' · ')
            ),
            target.source,
            ...(target.documents?.map((d) => d.text) ?? []),
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 60000)
        : record.turns
            .filter((t) => !t.note && t.role !== 'system')
            .map((t) => (t.speaker || t.role) + ' · ' + t.text)
            .join('\n')
            .slice(-60000)
      if (!text) throw Error(predict ? '请先导入本章原文或添加条目' : '存档没有可整理的对话')
      const result = (await api.post(
        predict ? '/table/campaign-advice' : '/table/campaign-recap',
        {
          module: { id, title: target.title, system: target.system, entries: [] },
          prompts: {},
          text,
          campaign: (story.overview ?? '').slice(0, 3000) + '\n' + history.slice(-2999),
        },
        { signal: ctrl.signal }
      )) as { log: string; advice: string }
      setDraft(predict ? { advice: result.advice } : result)
    } catch (e) {
      if (!ctrl.signal.aborted) fail(String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="row" ref={controls}>
        <select
          aria-label="记录章节"
          disabled={busy || !!draft}
          value={id}
          onChange={(e) => {
            select(e.target.value)
            fail('')
          }}
        >
          {members.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
        {history && (
          <button disabled={busy || !!draft} onClick={() => void summarize(m, true)}>
            <LuSparkles />
            推演本章
          </button>
        )}
        {record && (
          <>
            <select
              aria-label="跑团存档"
              disabled={busy || !!draft}
              value={record.id}
              onChange={(e) => choose(e.target.value)}
            >
              {records.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
            <button disabled={busy || !!draft} onClick={() => void summarize(m)}>
              <LuSparkles />
              AI 整理存档
            </button>
          </>
        )}
      </div>
      {busy && (
        <span role="status" tabIndex={-1}>
          整理中…
        </span>
      )}
      {error && <span role="alert">{error}</span>}
      {draft ? (
        <>
          {draft.log !== undefined && (
            <>
              <h2>实际进度草稿</h2>
              <textarea
                aria-label="实际进度草稿"
                rows={5}
                value={draft.log}
                onChange={(e) => setDraft({ ...draft, log: e.target.value })}
              />
            </>
          )}
          <h2>后续建议草稿</h2>
          <textarea
            aria-label="后续建议草稿"
            rows={4}
            value={draft.advice}
            onChange={(e) => setDraft({ ...draft, advice: e.target.value })}
          />
          <div className="row">
            <button onClick={() => setDraft(undefined)}>放弃草稿</button>
            <button
              style={goldBtn}
              onClick={() => {
                save({
                  ...m,
                  campaignLog: [m.campaignLog, draft.log].filter(Boolean).join('\n'),
                  campaignAdvice: [m.campaignAdvice, draft.advice].filter(Boolean).join('\n'),
                })
                setDraft(undefined)
              }}
            >
              确认追加
            </button>
          </div>
        </>
      ) : (
        <>
          <h2>实际进度</h2>
          <textarea
            aria-label="实际进度"
            rows={5}
            value={m.campaignLog ?? ''}
            onChange={(e) => save({ ...m, campaignLog: e.target.value })}
          />
          <h2>后续建议</h2>
          <textarea
            aria-label="后续建议"
            rows={4}
            value={m.campaignAdvice ?? ''}
            onChange={(e) => save({ ...m, campaignAdvice: e.target.value })}
          />
        </>
      )}
      {history && (
        <>
          <h2>各章进度</h2>
          <div className="story-options campaign-log">{history}</div>
        </>
      )}
    </>
  )
}
