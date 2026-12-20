import { useEffect, useState } from 'react'
import Link from '../../components/ResourceLink'
import { characters } from '../../api'
import { cardData, standard } from './npc'
import type { Entry, Module } from './store'
import { RecordText } from './records/RecordText'
type Props = { e: Entry; m: Module }
export function NpcData({ m, e }: Props) {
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
  const value = e.useCard
    ? data?.id === id
      ? data?.text || '角色卡未填写数值'
      : '读取中…'
    : standard(m, e)
  if (!value) return null
  return (
    <div className="fade-in" key={id ?? 'standard'}>
      <div className="record-heading">
        {id ? (
          <Link to={'/characters/' + encodeURIComponent(id)}>查看角色卡</Link>
        ) : (
          e.templateName || '属性与能力'
        )}
      </div>
      <RecordText text={value} />
    </div>
  )
}
