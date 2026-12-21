import { useState, useEffect } from 'react'
import { NpcData } from './NpcData'
import { characters } from '../../api'
import CharacterAI from '../../components/characters/CharacterAI'
import { compatible } from './sheet'
import { standard } from './npc'
import type { Entry, Module } from './store'
import { RecordText } from './records/RecordText'
import { Values } from './NpcValues'

type Props = { m: Module; e: Entry }
export function NpcFields({
  m,
  e,
  update,
  saveTemplate,
}: Props & {
  saveTemplate?: (name: string, value: string) => void
  update: (p: Partial<Entry>) => void
}) {
  const [name, rename] = useState('')
  const [cards, set] = useState<{ id: string; name: string }[]>([])
  const [failed, fail] = useState(false)
  const [choose, select] = useState(false)
  useEffect(() => {
    if (!choose && !e.useCard) return
    let active = true
    characters
      .list()
      .then((r) => {
        if (active) set(r.characters.filter((c) => compatible(m.system, c.schema_ref)))
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [choose, e.useCard, m.system])
  const prompt = [
    '根据以下 NPC 建卡，保留原名与原文数值，未说明的项目留空。',
    e.name,
    standard(m, e),
    e.identity,
    e.appearance,
    e.goal,
    e.text,
    ...(e.facts ?? []).map((f) => f.text),
  ]
    .filter(Boolean)
    .join('\n')
  const picking = choose || !!e.useCard
  return (
    <>
      <label>
        数值来源
        <select
          aria-label="数值来源"
          value={picking ? 'card' : 'standard'}
          onChange={(ev) => {
            const use = ev.target.value === 'card'
            select(use)
            update({ useCard: use && !!e.characterId })
          }}
        >
          <option value="standard">标准模板</option>
          <option value="card">角色卡</option>
        </select>
      </label>
      {picking ? (
        <div key="card" className="fade-in archive-card">
          <label>
            关联角色卡
            <select
              aria-label="关联角色卡"
              value={e.characterId ?? ''}
              onChange={(ev) => {
                const id = ev.target.value
                select(!!id)
                update({ characterId: id || undefined, useCard: !!id })
              }}
            >
              <option value="">未关联</option>
              {e.characterId && !cards.some((c) => c.id === e.characterId) && (
                <option value={e.characterId}>已关联角色卡</option>
              )}
              {cards.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {failed && <span role="alert">角色卡列表读取失败</span>}
          {!e.useCard && <span role="status">当前使用标准模板</span>}
          {e.kind === '人物' && (
            <CharacterAI
              system={m.system}
              npc={prompt}
              created={(id) => {
                set((old) => [...old, { id, name: e.name }])
                update({ characterId: id, useCard: true })
              }}
            />
          )}
          {e.useCard && <NpcData m={m} e={e} />}
        </div>
      ) : (
        <div key="standard" className="fade-in archive-standard">
          {(e.templateName || Object.keys(m.templates ?? {}).length > 0) && (
            <label>
              共用模板
              <select
                value={e.templateName ?? ''}
                onChange={(ev) => update({ templateName: ev.target.value || undefined })}
              >
                <option value="">直接填写</option>
                {e.templateName && !m.templates?.[e.templateName] && (
                  <option value={e.templateName}>{e.templateName}（未匹配）</option>
                )}
                {Object.keys(m.templates ?? {}).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          )}
          {e.templateName && m.templates?.[e.templateName] && (
            <RecordText text={m.templates[e.templateName]} />
          )}
          {e.statSource && e.numbers && <small>{e.statSource}</small>}
          <div className="archive-values">
            <Values m={m} e={e} update={update} />
          </div>
          {saveTemplate && !!e.numbers && (() => {
            const templateTitle = name.trim() || e.name.trim()
            return (
              <div className="row">
                <input
                  aria-label="新模板名称"
                  value={name}
                  placeholder={`默认：${e.name}`}
                  onChange={(ev) => rename(ev.target.value)}
                />
                <button
                  type="button"
                  title="将当前标准数据保存为共用模板并引用"
                  disabled={!templateTitle || templateTitle in (m.templates ?? {})}
                  onClick={() => {
                    saveTemplate(templateTitle, standard(m, e))
                    rename('')
                  }}
                >
                  另存为模板
                </button>
              </div>
            )
          })()}
        </div>
      )}
    </>
  )
}
