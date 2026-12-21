import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LuSparkles } from 'react-icons/lu'
import api from '../../api/client'
import { characters } from '../../api'
import CharacterDialog from './CharacterDialog'
import { fieldInput, ghostBtn, goldBtn } from './characterStyles'

type Values = Record<string, unknown>
type Draft = {
  data: Values
  entries: Record<string, Values>
  labels: Record<string, string>
  name: string
}
type Props =
  | { system: 'coc' | 'dnd'; disabled?: boolean; npc?: string; created: (id: string) => void }
  | {
      schema: string
      name: string
      data: Values
      entries: Values
      apply: (draft: Draft) => void
    }
export function emptyFields(current: Values, patch: Values) {
  return Object.fromEntries(
    Object.entries(patch).filter(([k]) => {
      const v = current[k]
      return (
        v == null ||
        (typeof v === 'string' && !v.trim()) ||
        (typeof v === 'object' && !Object.keys(v).length)
      )
    })
  )
}
function describe(value: unknown, entries: Draft['entries']): string {
  if (Array.isArray(value)) return value.map((v) => describe(v, entries)).join('、')
  if (value && typeof value === 'object') {
    const v = value as Values
    return String(
      v.name ||
        entries[String(v._ref)]?.name ||
        Object.values(v)
          .map((x) => describe(x, entries))
          .join(' · ')
    )
  }
  return String(value ?? '')
}
export default function CharacterAI(props: Props) {
  const create = 'system' in props
  const title = create ? (props.npc ? 'AI 创建并关联角色卡' : '自动生成') : 'AI 填写'
  const [open, show] = useState(false)
  const [text, input] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [draft, preview] = useState<Draft>()
  const [schemas, setSchemas] = useState<{ schema_id: string; name: string }[]>([])
  const [schema, select] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const system = create ? props.system : null
  useEffect(() => {
    if (!open || !system) return
    let live = true
    characters
      .listSchemas()
      .then((r) => {
        if (!live) return
        const list = r.schemas.filter((s) =>
          system === 'coc' ? /cthulhu|^coc/i.test(s.schema_id) : /^dnd|dungeons/i.test(s.schema_id)
        )
        setSchemas(list)
        select(list[0]?.schema_id ?? '')
        if (!list.length) fail('请先到角色页安装对应规则的角色卡。')
      })
      .catch(() => {
        if (live) fail('读取角色卡模板失败，请重新打开。')
      })
    return () => {
      live = false
    }
  }, [open, system])
  async function run(confirm: boolean) {
    setBusy(true)
    fail('')
    try {
      if (confirm && draft) {
        if (create) {
          const card = await characters.create({
            schema_ref: schema,
            name: draft.name,
            data: draft.data,
          })
          props.created(card.id)
        } else props.apply({ ...draft, data: emptyFields(props.data, draft.data) })
        show(false)
      } else {
        const context = create
          ? {}
          : {
              name: props.name,
              data: props.data,
              reference_names: Object.fromEntries(
                Object.entries(props.entries).map(([id, v]) => [id, (v as Values | null)?.name])
              ),
            }
        const result = (await api.post('/table/character-draft', {
          create,
          schema_ref: create ? schema : props.schema,
          requirements: text,
          ...context,
        })) as Draft
        preview(result)
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '请求失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        type="button"
        title={title}
        aria-label={title}
        className={create ? undefined : 'character-ai-fill'}
        style={create ? ghostBtn : { ...ghostBtn, padding: 8 }}
        disabled={create && props.disabled}
        onClick={() => {
          fail('')
          preview(undefined)
          input(create ? (props.npc ?? '') : '')
          show(true)
        }}
      >
        <LuSparkles size={16} />
        {create && title}
      </button>
      {open &&
        createPortal(
          <CharacterDialog
            title={create ? '自动生成角色卡' : 'AI 填写'}
            maxWidth={560}
            initialFocusRef={ref}
            onClose={busy ? undefined : () => show(false)}
          >
            <div style={{ display: 'grid', gap: 14 }}>
              {create && schemas.length > 1 && (
                <select
                  aria-label="角色卡模板"
                  style={fieldInput}
                  value={schema}
                  disabled={busy}
                  onChange={(e) => {
                    select(e.target.value)
                    preview(undefined)
                  }}
                >
                  {schemas.map((s) => (
                    <option key={s.schema_id} value={s.schema_id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              <label style={{ display: 'grid', gap: 6, fontSize: 13, color: 'var(--text-dim)' }}>
                角色要求
                <textarea
                  ref={ref}
                  rows={4}
                  maxLength={create && props.npc ? 16000 : 3000}
                  disabled={busy}
                  style={{ ...fieldInput, resize: 'vertical', lineHeight: 1.6 }}
                  value={text}
                  placeholder={
                    create
                      ? '例如，擅长调查的退休医生，怕水，随身带着旧怀表'
                      : '例如，结合已有经历补充性格、信念和人际关系'
                  }
                  onChange={(e) => {
                    input(e.target.value)
                    preview(undefined)
                  }}
                />
              </label>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                {create
                  ? props.npc
                    ? 'NPC 资料将发给已配置的模型，确认后创建角色卡并切换关联。'
                    : '要求将发给已配置的模型，确认后创建并选中角色卡。'
                  : '现有角色数据和要求将发给已配置的模型，仅补空白项。'}
              </span>
              {draft && (
                <div style={{ maxHeight: '32dvh', overflow: 'auto', overflowWrap: 'anywhere' }}>
                  <strong>
                    {create ? draft.name + ' · ' : ''} {Object.keys(draft.data).length} 项建议
                  </strong>
                  {Object.entries(draft.data).map(([key, v]) => (
                    <div
                      key={key}
                      style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}
                    >
                      <span style={{ color: 'var(--text-muted)', marginRight: 12 }}>
                        {draft.labels[key]}
                      </span>
                      {describe(v, draft.entries)}
                    </div>
                  ))}
                </div>
              )}
              {error && (
                <div role="alert" style={{ color: 'var(--danger)' }}>
                  {error}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" style={ghostBtn} disabled={busy} onClick={() => show(false)}>
                  取消
                </button>
                <button
                  style={draft ? ghostBtn : goldBtn}
                  disabled={busy || (create && !schema)}
                  onClick={() => void run(false)}
                >
                  {busy ? '处理中…' : draft ? '重新生成' : '生成建议'}
                </button>
                {draft && (
                  <button style={goldBtn} disabled={busy} onClick={() => void run(true)}>
                    {create ? (props.npc ? '创建并关联' : '创建并选中') : '填入空白项'}
                  </button>
                )}
              </div>
            </div>
          </CharacterDialog>,
          window.document.body
        )}
    </>
  )
}
