import { useRef, useState } from 'react'
import { LuClipboardCheck } from 'react-icons/lu'
import PrepDialog from './PrepDialog'
import type { Entry, Module } from './store'

export function PrepReport({ m, inspect }: { m: Module; inspect?: (e: Entry) => void }) {
  const pending = useRef<Entry | null>(null)
  const [opened, set] = useState(false)
  const rows = m.entries
  const warnings = m.prepReport
  if (!warnings) return null
  const counts = [
    ['条目', rows.length],
    ['事件', rows.filter((e) => e.kind === '事件').length],
    ['关联', rows.reduce((n, e) => n + (e.links?.length ?? 0), 0)],
    ['分支', rows.reduce((n, e) => n + (e.branches?.length ?? 0), 0)],
  ]
  const groups = new Map<string, string[]>()
  for (const w of warnings) {
    const k = /关联|关系|分支/.test(w)
      ? '条目关系'
      : /页码|引文/.test(w)
        ? '原文来源'
        : /披露|正文|分类|排序/.test(w)
          ? '条目内容'
          : '其他'
    groups.set(k, [...(groups.get(k) ?? []), w])
  }
  return (
    <>
      <button type="button" onClick={() => set(true)}>
        <LuClipboardCheck />
        备团报告{warnings.length ? ' · ' + warnings.length : ''}
      </button>
      {opened && (
        <PrepDialog
          title="备团报告"
          close={() => {
            set(false)
            if (pending.current) inspect?.(pending.current)
            pending.current = null
          }}
          width={720}
        >
          {(dismiss) => (
            <div className="note-source">
              <div className="folio-counts">
                {counts.map(([k, n]) => (
                  <div key={k} role="group" aria-label={k + ' ' + n}>
                    <strong>{n}</strong>
                    {k}
                  </div>
                ))}
              </div>
              <strong>上次解析待核对 · {warnings.length}</strong>
              {[...groups].map(([title, items]) => (
                <div key={title}>
                  <div className="record-heading">
                    {title} · {items.length}
                  </div>
                  {items.map((line, i) => {
                    const parts = line
                      .split(' · ')
                      .slice(1)
                      .map((s) => s.split(' → ')[0])
                    const targets = inspect
                      ? rows.filter((e) => e.name && parts.includes(e.name))
                      : []
                    return (
                      <div className="folio-issue" key={i}>
                        <span>{line}</span>
                        {targets.length === 1 && (
                          <button
                            onClick={() => {
                              pending.current = targets[0]
                              dismiss()
                            }}
                          >
                            定位条目
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </PrepDialog>
      )}
    </>
  )
}
