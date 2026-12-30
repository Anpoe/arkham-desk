import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { characters, type Schema } from '../../api'
import type { Entry, Module } from '../../views/table/store'
import EntryDialog from '../../views/table/EntryDialog'
import CharacterDialog from '../characters/CharacterDialog'
import CharacterSheet from '../characters/CharacterSheet'
import type { SheetDocument } from '../characters/LayoutRenderer'
import { ActorContext } from './ActorLinks'
function ReadSheet({ id, close }: { id: string; close: () => void }) {
  const { t } = useTranslation()
  const [loaded, set] = useState<{ c: Schema<'CharacterDetail'>; doc: SheetDocument } | null>()
  useEffect(() => {
    let active = true
    async function load() {
      const c = await characters.get(id)
      if (c.schema_missing) throw Error()
      const schema = await characters.getSchema(c.schema_ref)
      if (active) set({ c, doc: schema.document as SheetDocument })
    }
    void load().catch(() => {
      if (active) set(null)
    })
    return () => {
      active = false
    }
  }, [id])
  return createPortal(
    <CharacterDialog title={loaded?.c.name || t('desk.viewCard')} onClose={close} maxWidth={1000}>
      {loaded === null ? (
        <span role="alert">{t('desk.cardMissing')}</span>
      ) : loaded ? (
        <CharacterSheet
          document={loaded.doc}
          schemaId={loaded.c.schema_ref}
          data={loaded.c.data}
          entries={loaded.c.entries ?? {}}
          readOnly
        />
      ) : (
        t('hosting.pickLoading')
      )}
    </CharacterDialog>,
    document.body
  )
}
export default function CombatReferences({
  module,
  roster = [],
  children,
}: {
  module?: Module
  roster?: { key: string; entry: Entry }[]
  children: ReactNode
}) {
  const [trail, setTrail] = useState<Entry[]>([])
  const [id, sheet] = useState<string>()
  const inspect = (entry: Entry) =>
    setTrail((prev) => [...prev.filter((e) => e.id !== entry.id), entry])
  const lookup = (key?: string) =>
    key
      ? (roster.find((r) => r.key === key)?.entry ??
        module?.entries.find((e) => JSON.stringify([module.id, e.id]) === key))
      : undefined
  return (
    <ActorContext.Provider value={{ inspect, lookup, sheet }}>
      {children}
      {trail.length > 0 && (
        <EntryDialog
          m={
            module ?? { id: 'local', title: '', system: 'dnd', entries: roster.map((r) => r.entry) }
          }
          cards={trail}
          inspect={inspect}
          close={() => setTrail([])}
          remove={(e) => setTrail((prev) => prev.filter((item) => item.id !== e.id))}
        />
      )}
      {id && <ReadSheet key={id} id={id} close={() => sheet(undefined)} />}
    </ActorContext.Provider>
  )
}
