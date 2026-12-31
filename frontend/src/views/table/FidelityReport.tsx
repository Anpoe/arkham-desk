import type { Entry, Module } from './store'
import { useTranslation } from 'react-i18next'

export type Fidelity = {
  edition?: string
  adopted?: boolean
  total: number
  state: string
  raw: Record<string, string>
  ranges: number[][]
  pages: Record<
    string,
    {
      page: number
      chapter: string
      kind: string
      reason?: string
      flags: string[]
      corrections: { before: string; after: string; reason: string; evidence: string }[]
      references: { anchor: string; target?: number }[]
    }
  >
  draft?: Entry[]
  parserWarnings?: string[]
  quarantine?: { name: string; page?: number; numbers?: string; text: string }[]
  history: {
    entry: string
    field: string
    reason: string
    quote?: string
    page: number
    before?: Record<string, unknown>
    after?: Record<string, unknown>
  }[]
  issues?: { kind: string; entry?: string; message: string; level: string }[]
}
export function downloadReport(title: string, content: unknown) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' })
  )
  link.download = title + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function FidelityReport({ m }: { m: Module }) {
  const { i18n } = useTranslation()
  const en = i18n.language?.startsWith('en')
  const f = m.fidelity
  if (!f) return null
  const pages = Object.values(f.pages)
  const changes = pages.flatMap((p) => p.corrections.map((c) => ({ ...c, page: p.page })))
  const names = new Map(m.entries.map((e) => [e.id, e.name]))
  const state = en
    ? ({
        资料整理中: 'Reading',
        等待解析: 'Ready for extraction',
        存在待核对项: 'Needs review',
        验收完成: 'Checks passed',
      }[f.state] ?? f.state)
    : f.state
  return (
    <section className="prep-fidelity" aria-label={en ? 'Source review' : '原作核验'}>
      <div className="record-heading">{state}</div>
      <div className="row">
        {!!f.draft?.length && (
          <button type="button" onClick={() => downloadReport(m.title + '-初稿', f.draft)}>
            {f.adopted
              ? en
                ? 'Save baseline (GM only)'
                : '下载接入快照（含主持人秘密）'
              : en
                ? 'Save draft (GM only)'
                : '下载初稿（含主持人秘密）'}
          </button>
        )}
        <button type="button" onClick={() => downloadReport(m.title + '-核验记录', f)}>
          {en ? 'Save audit (GM only)' : '下载核验记录（含主持人秘密）'}
        </button>
      </div>
      {!!pages.length && (
        <details>
          <summary>
            {en ? 'Source pages' : '原书页码'} · {pages.length}
          </summary>
          <div className="fade-in">
            {pages.map((p) => (
              <div key={p.page} className="folio-issue">
                <span>
                  {p.page} · {p.chapter} · {p.kind} {p.reason}
                  {p.references.map((r, i) => (
                    <span key={i}>
                      {' '}
                      · {r.anchor} → {r.target ?? '?'}
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
      {!!(changes.length + f.history.length) && (
        <details>
          <summary>
            {en ? 'Corrections' : '校正与修复'} · {changes.length + f.history.length}
          </summary>
          <div className="fade-in">
            {changes.map((c, i) => (
              <p key={i}>
                {c.page} · {c.reason} · {c.evidence}
                <br />
                {c.before} → {c.after}
              </p>
            ))}
            {f.history.map((c, i) => (
              <p key={i}>
                {c.page} · {names.get(c.entry)} · {c.reason}
                <br />
                {c.quote}
                {!!Object.keys(c.after ?? {}).length && (
                  <>
                    <br />
                    {JSON.stringify(c.before)} → {JSON.stringify(c.after)}
                  </>
                )}
              </p>
            ))}
          </div>
        </details>
      )}
      {!!f.quarantine?.length && (
        <details>
          <summary>
            {en ? 'Unverified extraction' : '未采用的原始提取'} · {f.quarantine.length}
          </summary>
          <div className="fade-in">
            {f.quarantine.map((q, i) => (
              <p key={i}>
                {q.page} · {q.name}
                <br />
                {q.numbers}
                <br />
                {q.text}
              </p>
            ))}
          </div>
        </details>
      )}
      {!!f.parserWarnings?.length && (
        <details>
          <summary>
            {en ? 'Initial warnings' : '初稿提示'} · {f.parserWarnings.length}
          </summary>
          <div className="fade-in">
            {f.parserWarnings.map((w, i) => (
              <p key={i}>{w}</p>
            ))}
          </div>
        </details>
      )}
    </section>
  )
}
