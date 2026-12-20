import { useState } from 'react'
import { LuFileText, LuLayoutTemplate, LuPlus, LuX } from 'react-icons/lu'
import { RecordText } from './records'
import { MentionTextarea, MonsterEditor, RandomTableEditor } from './StructuredEditors'
import type { EntrySectionDef } from './prepTemplates'
import type { Entry, System } from './store'

function parseSections(text: string, defs: EntrySectionDef[]) {
  const values = new Map<string, string>()
  const extras: { label?: string; body: string }[] = []
  const known = new Set(defs.map((d) => d.label))
  const normalized = text.replace(/(^|\r?\n)【第\s*\d+\s*页】\s*/g, '$1').trim()
  if (normalized) {
    for (const part of normalized.split(/\r?\n(?=【[^】\n]{1,80}】)/)) {
      const m = part.match(/^【([^】\n]{1,80})】\s*/)
      const label = m?.[1]
      const body = part.slice(m?.[0].length ?? 0).trim()
      if (label && known.has(label)) {
        const prev = values.get(label)
        values.set(label, prev ? `${prev}\n${body}`.trim() : body)
      } else if (label || body) {
        extras.push({ label, body })
      }
    }
  }
  return { values, extras }
}

function serializeSections(
  defs: EntrySectionDef[],
  values: Map<string, string>,
  extras: { label?: string; body: string }[]
) {
  const parts: string[] = []
  for (const d of defs) {
    const val = (values.get(d.label) ?? '').trim()
    if (val) parts.push(`【${d.label}】\n${val}`)
  }
  for (const ex of extras) {
    if (!ex.body.trim()) continue
    parts.push(ex.label ? `【${ex.label}】\n${ex.body.trim()}` : ex.body.trim())
  }
  return parts.join('\n')
}

export default function EntryBody({
  text,
  change,
  template,
  kind,
  system,
  sections = [],
  entries,
  currentId,
  onOpen,
}: {
  text: string
  change: (text: string) => void
  template?: string
  kind?: string
  system?: System
  sections?: EntrySectionDef[]
  entries?: Entry[]
  currentId?: string
  onOpen?: (e: Entry) => void
}) {
  const [preview, setPreview] = useState(false)
  const [raw, setRaw] = useState(false)
  const [customDrafts, setCustomDrafts] = useState<{ label: string; body: string }[]>([])
  const isTable = kind === '随机表'
  const isMonster = system === 'dnd' && kind === '怪物'
  const hasStructured = isTable || isMonster || sections.length > 0
  const structured = hasStructured && !raw
  const { values, extras } =
    structured && !isTable && !isMonster
      ? parseSections(text, sections)
      : { values: new Map<string, string>(), extras: [] }

  const addCustomSection = () => {
    setPreview(false)
    if (isMonster) {
      const next = text.trim() ? `${text.trim()}\n【自定义小节】\n补充内容` : '【自定义小节】\n补充内容'
      change(next)
      return
    }
    setCustomDrafts((prev) => [...prev, { label: '', body: '' }])
  }

  return (
    <div className="folio-body">
      <div className="folio-bar">
        <LuFileText />
        条目内容
        {!preview && structured && !isTable && (
          <button type="button" onClick={addCustomSection}>
            <LuPlus />
            添加小节
          </button>
        )}
        {!preview && hasStructured && (
          <button type="button" aria-pressed={raw} onClick={() => setRaw(!raw)}>
            {raw ? '分项填写' : '原文编辑'}
          </button>
        )}
        {!preview && !structured && template && !text.trim() && (
          <button type="button" onClick={() => change(template)}>
            <LuLayoutTemplate />
            套用模板
          </button>
        )}
        <button aria-pressed={preview} onClick={() => setPreview(!preview)}>
          {preview ? '编辑正文' : '预览正文'}
        </button>
      </div>
      {preview ? (
        <div className="record-fact fade-in">
          <RecordText
            text={text || '暂无内容'}
            entries={entries}
            currentId={currentId}
            onOpen={onOpen}
          />
        </div>
      ) : structured && isTable ? (
        <RandomTableEditor text={text} change={change} entries={entries} currentId={currentId} />
      ) : structured && isMonster ? (
        <MonsterEditor text={text} change={change} entries={entries} currentId={currentId} />
      ) : structured ? (
        <div className="folio-sections fade-in">
          {sections.map((sec) => (
            <label key={sec.label} className="folio-section-field">
              <span>{sec.label}</span>
              <MentionTextarea
                entries={entries}
                currentId={currentId}
                aria-label={sec.label}
                placeholder={(sec.hint || `填写${sec.label}…`) + '（输入 @ 可引用词条）'}
                value={values.get(sec.label) ?? ''}
                rows={sec.rows ?? 2}
                onChange={(val) => {
                  const next = new Map(values)
                  next.set(sec.label, val)
                  change(serializeSections(sections, next, extras))
                }}
              />
            </label>
          ))}
          {extras.map((ex, i) => (
            <div key={`extra-${i}`} className="folio-section-field folio-custom-section">
              <div className="folio-custom-head">
                <input
                  aria-label={`自定义小节标题 ${i + 1}`}
                  value={ex.label ?? ''}
                  placeholder="小节标题（如：特殊机制、DM备注）"
                  onChange={(e) => {
                    const nextExtras = extras.map((x, j) =>
                      j === i ? { ...x, label: e.target.value } : x
                    )
                    change(serializeSections(sections, values, nextExtras))
                  }}
                />
                <button
                  type="button"
                  aria-label="删除小节"
                  onClick={() => {
                    const nextExtras = extras.filter((_, j) => j !== i)
                    change(serializeSections(sections, values, nextExtras))
                  }}
                >
                  <LuX />
                </button>
              </div>
              <MentionTextarea
                entries={entries}
                currentId={currentId}
                aria-label={ex.label || '补充说明'}
                value={ex.body}
                rows={3}
                onChange={(val) => {
                  const nextExtras = extras.map((x, j) =>
                    j === i ? { ...x, body: val } : x
                  )
                  change(serializeSections(sections, values, nextExtras))
                }}
              />
            </div>
          ))}
          {customDrafts.map((cd, i) => (
            <div key={`draft-${i}`} className="folio-section-field folio-custom-section">
              <div className="folio-custom-head">
                <input
                  aria-label={`新小节标题 ${i + 1}`}
                  value={cd.label}
                  placeholder="小节标题（如：特殊机制、DM备注）"
                  onChange={(e) => {
                    const label = e.target.value
                    setCustomDrafts((prev) =>
                      prev.map((x, j) => (j === i ? { ...x, label } : x))
                    )
                  }}
                />
                <button
                  type="button"
                  aria-label="移除小节"
                  onClick={() => setCustomDrafts((prev) => prev.filter((_, j) => j !== i))}
                >
                  <LuX />
                </button>
              </div>
              <MentionTextarea
                entries={entries}
                currentId={currentId}
                aria-label="新小节内容"
                placeholder="输入内容（输入 @ 可引用词条），填写后自动保存…"
                value={cd.body}
                rows={2}
                onChange={(val) => {
                  const next = { label: cd.label.trim() || '自定义小节', body: val }
                  if (val.trim()) {
                    setCustomDrafts((prev) => prev.filter((_, j) => j !== i))
                    change(serializeSections(sections, values, [...extras, next]))
                  } else {
                    setCustomDrafts((prev) =>
                      prev.map((x, j) => (j === i ? { ...x, body: val } : x))
                    )
                  }
                }}
              />
            </div>
          ))}
        </div>
      ) : (
        <MentionTextarea
          entries={entries}
          currentId={currentId}
          className="fade-in"
          aria-label="条目内容"
          placeholder={template || '记录细节、触发条件和关联线索…（输入 @ 可引用词条）'}
          value={text}
          rows={10}
          onChange={change}
        />
      )}
    </div>
  )
}
