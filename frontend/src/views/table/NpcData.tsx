import { normalizeMonsterHeader } from './monsterStats'
import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { ActorContext } from '../../components/gmScreen/ActorLinks'
import { useEffect, useState } from 'react'
import Link from '../../components/ResourceLink'
import { characters } from '../../api'
import { cardData, standard } from './npc'
import type { Entry, Module } from './store'
import { RecordText } from './records/RecordText'
type Props = { e: Entry; m: Module }
export function withFallbackMeta(numbers: string, text: string): string {
  const missing: string[] = []
  for (const key of ['体型', '类别', '阵营']) {
    if (new RegExp(`(?:^|\\n)${key}\\s*[：:]`).test(numbers)) continue
    const match = text.match(new RegExp(`(?:^|\\n)${key}\\s*[：:]\\s*([^\\r\\n]+)`))
    if (match?.[1]?.trim()) missing.push(`${key}：${match[1].trim()}`)
  }
  return missing.length ? [...missing, numbers].filter(Boolean).join('\n') : numbers
}

export function stripHoistedMonsterMeta(text: string): string {
  const cleaned = text.replace(
    /(^|\n)【基本信息】\s*\n((?:(?:体型|类别|阵营)\s*[：:][^\r\n]*(?:\r?\n|$))+)/g,
    '$1'
  )
  return cleaned.replace(/\n{3,}/g, '\n\n').trim()
}

export function NpcData({ m, e }: Props) {
  const ref = useContext(ActorContext)
  const { t } = useTranslation()
  const id = e.useCard ? e.characterId : undefined
  const [data, set] = useState<{ id: string; text?: string; error?: boolean }>()
  useEffect(() => {
    if (!id) return
    let active = true
    const refresh = () =>
      characters
        .get(id)
        .then((c) => {
          if (active) set({ id, text: cardData(m.system, c) })
        })
        .catch(() => {
          if (active) set({ id, error: true })
        })
    const onFocus = () => void refresh()
    onFocus()
    window.addEventListener('focus', onFocus)
    return () => {
      active = false
      window.removeEventListener('focus', onFocus)
    }
  }, [id, m.system])
  if (e.useCard && (!id || (data?.id === id && data.error)))
    return <span role="alert">角色卡不可用，请重新关联或切换标准模板</span>
  const rawValue = e.useCard
    ? data?.id === id
      ? data?.text || '角色卡未填写数值'
      : '读取中…'
    : standard(m, e)
  const value =
    !e.useCard && m.system === 'dnd' && e.kind === '怪物' && rawValue
      ? normalizeMonsterHeader(withFallbackMeta(rawValue, e.text ?? ''))
      : rawValue
  if (!value) return null
  return (
    <div className="fade-in" key={id ?? 'standard'}>
      <div className="record-heading">
        {id ? (
          ref ? (
            <button className="enc-trigger" type="button" onClick={() => ref.sheet(id)}>
              {t('desk.viewCard')}
            </button>
          ) : (
            <Link to={'/characters/' + encodeURIComponent(id)}>查看角色卡</Link>
          )
        ) : (
          e.templateName || '属性与能力'
        )}
      </div>
      <RecordText text={value} />
    </div>
  )
}
