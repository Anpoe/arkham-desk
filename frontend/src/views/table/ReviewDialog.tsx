import { Disclosure, RecordMeta, RecordText } from './records'
import { useState } from 'react'
import { LuSparkles } from 'react-icons/lu'
import Floating from '../../components/Floating'
import { goldBtn } from '../../components/characters/characterStyles'
import PrepDialog from './PrepDialog'
import { bindSettings, reviewModule, type Entry, type Module, type Settings } from './store'

export function previewReview(
  entries: Entry[],
  changes: Awaited<ReturnType<typeof reviewModule>>['changes']
) {
  const next = new Map(entries.map((e) => [e.id, e]))
  const names = new Map(entries.map((e) => [e.id, e.name]))
  for (const c of changes) if (c.name) names.set(c.id, c.name)
  const summary = []
  for (const c of changes) {
    const old = next.get(c.id)
    const item = { ...old, ...c } as Entry
    const lines: { label: string; before?: string; value: string }[] = []
    const labels = {
      kind: '类型',
      name: '名称',
      text: '内容',
      identity: '身份',
      appearance: '外貌',
      goal: '动机',
      disclosure: '披露条件',
      when: '时间',
      order: '顺序',
    }
    for (const k of Object.keys(labels) as (keyof typeof labels)[]) {
      if (!old && (k === 'kind' || k === 'name')) continue
      if (item[k] !== old?.[k]) {
        lines.push({ label: labels[k], before: old?.[k]?.toString(), value: String(item[k] ?? '') })
      }
    }
    if (c.tags) {
      const extra = [...new Set(c.tags)].filter((t) => !old?.tags?.includes(t))
      item.tags = [...(old?.tags ?? []), ...extra]
      for (const value of extra) lines.push({ label: '新增标签', value })
    }
    for (const field of ['links', 'branches'] as const) {
      const edges = [...(old?.[field] ?? [])]
      for (const edge of c[field] ?? []) {
        if (edges.some((l) => l.to === edge.to && l.label === edge.label)) continue
        edges.push(edge)
        lines.push({
          label: (field === 'links' ? '关联' : '分支') + ' · ' + edge.label,
          value: names.get(edge.to) ?? edge.to,
        })
      }
      if (edges.length) item[field] = edges
    }
    if (!lines.length) continue
    next.set(item.id, item)
    summary.push({ item, old, lines })
  }
  return { summary, entries: [...next.values()] }
}

export default function ReviewDialog({
  m,
  settings,
  apply,
  close,
}: {
  m: Module
  settings: Settings
  apply: (entries: Entry[]) => void
  close: () => void
}) {
  const [instruction, write] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [preview, show] = useState<ReturnType<typeof previewReview>>()
  const source = [m.source, ...(m.documents ?? []).map((d) => d.title + '\n' + d.text)]
    .filter(Boolean)
    .join('\n\n')
  const [include, toggle] = useState(!!source && source.length <= 80000)
  async function submit() {
    setBusy(true)
    fail('')
    try {
      const { changes, warnings } = await reviewModule(
        bindSettings(m, settings),
        instruction.trim(),
        include ? source : ''
      )
      show(previewReview(m.entries, changes))
      if (warnings?.length) fail(warnings.join('；'))
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <PrepDialog title="AI 二次整理" width={720} close={close}>
      <div className="note-source">
        {!preview ? (
          <>
            <label htmlFor="review-instruction">整理要求</label>
            <textarea
              id="review-instruction"
              rows={5}
              maxLength={4000}
              disabled={busy}
              value={instruction}
              onChange={(e) => write(e.target.value)}
              placeholder="例如：只检查组织和成员关系，区分机构与办公地点，保留人物原文。留空则全面复核。"
            />
            {!!source && (
              <label>
                <input
                  type="checkbox"
                  checked={include}
                  disabled={busy || source.length > 80000}
                  onChange={(e) => toggle(e.target.checked)}
                />{' '}
                参考模组原文{source.length > 80000 ? '（超过 8 万字，本次仅使用条目）' : ''}
              </label>
            )}
            <div>
              将向备团模型发送 {m.entries.length} 条笔记{include ? '和原文' : ''}
              及整理要求，可能产生费用。
            </div>
            <div className="row">
              <button onClick={close}>取消</button>
              <button style={goldBtn} disabled={busy} onClick={() => void submit()}>
                <LuSparkles />
                生成预览
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>
              {preview.summary.length
                ? '待确认 · ' + preview.summary.length + ' 条'
                : '暂无建议修改'}
            </h2>
            {preview.summary.map(({ item, old, lines }) => (
              <section key={item.id} className="record-review fade-in">
                <div className="record-trigger">
                  <span className="record-kind">{old ? '修改' : '新增'}</span>
                  <strong>{item.name}</strong>
                </div>
                <div className="record-meta">
                  <RecordMeta entry={item} />
                  {!item.secret && <span>公开</span>}
                </div>
                {lines.map(({ label, before, value }, i) => {
                  const display = (v: string) =>
                    !v ? (
                      '（空）'
                    ) : label === '披露条件' ? (
                      <Disclosure value={v} />
                    ) : (
                      <RecordText text={v} />
                    )
                  return (
                    <div key={i} className="record-diff">
                      <strong>{label}</strong>
                      <div>
                        {before !== undefined && (
                          <div className="record-old">
                            <span>原</span>
                            <div>{display(before)}</div>
                          </div>
                        )}
                        <div className="record-new">
                          <span>新</span>
                          <div>{display(value)}</div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </section>
            ))}
            <div className="row">
              <button onClick={() => show(undefined)}>修改要求</button>
              <button onClick={close}>取消</button>
              {!!preview.summary.length && (
                <button style={goldBtn} onClick={() => apply(preview.entries)}>
                  应用并自动保存
                </button>
              )}
            </div>
          </>
        )}
        <Floating text={busy ? 'AI 整理中…' : error} busy={busy} error={!!error} />
      </div>
    </PrepDialog>
  )
}
