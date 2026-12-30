import { useState } from 'react'
import { createPortal } from 'react-dom'
import CharacterDialog from '../../components/characters/CharacterDialog'
import { Picker } from './RollPicker'
import { LuDices } from 'react-icons/lu'
import type { Source, Scene } from '../../components/campaigns/stageModel'
import './rollTables.css'
export function CampaignTables({
  campaign,
  modules,
  scene,
}: {
  campaign: string
  modules: Source[]
  scene?: Scene | null
}) {
  const [open, show] = useState(false)
  const choices = modules
    .flatMap((m) =>
      m.entries
        .filter((e) => e.kind === '随机表')
        .map((e) => {
          const linked =
            m.id === scene?.module?.id &&
            (scene?.entry.links?.some((l) => l.to === e.id) ||
              e.links?.some((l) => l.to === scene?.entry.id))
          return {
            name: e.name,
            text: e.text,
            linked,
            source: (linked ? '当前场景 · ' : '') + m.title + (e.page ? ' · p.' + e.page : ''),
          }
        })
    )
    .sort((a, b) => Number(!!b.linked) - Number(!!a.linked))
  return (
    <>
      <button type="button" className="stage-link rt-trigger" onClick={() => show(true)}>
        <LuDices size={16} />
        随机表
      </button>
      {open &&
        createPortal(
          <CharacterDialog title="随机表 · 主持暗掷" maxWidth={560} onClose={() => show(false)}>
            <Picker choices={choices} campaign={campaign} />
          </CharacterDialog>,
          document.body
        )}
    </>
  )
}
