import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LuCheck, LuPencil } from 'react-icons/lu'
import type { LayoutNode } from './LayoutRenderer'

type Values = Record<string, unknown>

function text(node: LayoutNode): string {
  return node.text ?? node.children?.map(text).join('') ?? ''
}

function languageSummary(values: Values, entries: Values) {
  const fixed = String(values.cn_linked_languages ?? '').split('、')
  const chosen = Array.isArray(values.languages) ? values.languages : []
  const names = chosen.map((row) => {
    if (typeof row === 'string') return row
    const entry = entries[row?._ref] as Values | undefined
    return String(entry?.name || row?.name || row?._ref || '')
  })
  const languages = new Set([...fixed, ...names].map((name) => name.trim()).filter(Boolean))
  if (typeof values.languages === 'string' && values.languages.trim()) {
    languages.add(values.languages.trim())
  }
  const used = chosen.filter((row) => row?._ref).length
  return {
    languages: [...languages],
    remaining: Math.max(0, Number(values.cn_language_choices || 0) - used),
  }
}

interface Props {
  heading: ReactNode
  rows: LayoutNode[]
  values: Values
  entries: Values
  editable: boolean
  children: ReactNode
}

export default function TrainingCard({
  heading,
  rows,
  values,
  entries,
  editable,
  children,
}: Props) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const { languages, remaining } = languageSummary(values, entries)
  const empty = <span className="training-empty">{t('characterProfile.none')}</span>
  const edit = editable && editing
  const choices = t('characterProfile.languageChoices') + ' ' + remaining
  return (
    <>
      <div className="training-heading">
        <h3>{heading}</h3>
        {editable && (
          <button type="button" onClick={() => setEditing(!editing)} aria-expanded={edit}>
            {edit ? <LuCheck size={15} /> : <LuPencil size={14} />}
            {edit ? t('common.done') : t('common.edit')}
          </button>
        )}
      </div>
      {edit
        ? children
        : rows.map((row, index) => {
            // Desktop nests the caption with the options, mobile places it beside them.
            const [caption, control] = row.children ?? []
            if (!caption || !control || row.tag === 'g-if') return null
            const options =
              (control.tag === 'label' ? row : control).children
                ?.flatMap((label) => label.children ?? [])
                .filter((option) => option.tag === 'g-option') ?? []
            const field = control.attrs?.name
            const isLanguages = row.attrs?.class?.includes('profile-training-languages')
            let content: ReactNode
            if (options.length) {
              content = (
                <div className="training-armor">
                  {options.map(({ attrs = {} }) => {
                    const list = values[attrs.field]
                    const active = Array.isArray(list) && list.includes(attrs.value)
                    return (
                      <span key={attrs.value} data-active={active}>
                        {active && <LuCheck size={12} />}
                        {attrs.label || attrs.value}
                      </span>
                    )
                  })}
                </div>
              )
            } else if (isLanguages) {
              content = (
                <div className="training-languages">
                  {languages.map((name) => (
                    <span key={name}>{name}</span>
                  ))}
                  {!languages.length && !remaining && empty}
                  {remaining > 0 && (
                    <span title={choices} aria-label={choices}>
                      {editable ? (
                        <button type="button" onClick={() => setEditing(true)} aria-label={choices}>
                          +{remaining}
                        </button>
                      ) : (
                        '+' + remaining
                      )}
                    </span>
                  )}
                </div>
              )
            } else if (field) {
              content = String(values[field] ?? '').trim() || empty
            } else return null
            return (
              <div className="training-line" key={index}>
                <span>{text(caption)}</span>
                {editable && field ? (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    title={t('common.edit') + ' ' + text(caption)}
                  >
                    {content}
                  </button>
                ) : (
                  <div>{content}</div>
                )}
              </div>
            )
          })}
    </>
  )
}
