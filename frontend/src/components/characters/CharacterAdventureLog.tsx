import { campaigns } from '../../api'
import { useJournalSort, moveItem } from './useJournalSort'
import useConfirmation from '../../hooks/useConfirmation'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { LuBackpack, LuBookOpen, LuChevronRight, LuPlus } from 'react-icons/lu'
import AdventureActions from './AdventureActions'
import CharacterAdventureRecord from './CharacterAdventureRecord'
import { fieldInput, ghostBtn, goldBtn } from './characterStyles'
import {
  readAdventureLog,
  type Adventure,
  type AdventureEntry,
  type AdventureLog,
} from './adventureLog'
import type { ReactNode } from 'react'
import './characterAdventureLog.css'

// LAN HTTP pages have getRandomValues but may lack the secure-context UUID API.
const uid = () => {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export default function CharacterAdventureLog({
  value,
  readOnly,
  campaignId,
  campaignNames = {},
  onChange,
  wealth,
}: {
  value: unknown
  readOnly: boolean
  campaignId?: string
  campaignNames?: Record<string, string>
  onChange: (value: AdventureLog) => void
  wealth?: ReactNode
}) {
  const { t } = useTranslation()
  const [linking, setLinking] = useState<string>()
  const log = readAdventureLog(value)
  const [pages, setPages] = useState<
    Record<string, Awaited<ReturnType<typeof campaigns.listWikiPages>>>
  >({})
  const linkedIds = JSON.stringify(
    [
      ...new Set(log.adventures.map((a) => a.campaign_id).filter((id) => id && campaignNames[id])),
    ].sort()
  )
  useEffect(() => {
    let live = true
    for (const id of JSON.parse(linkedIds) as string[]) {
      campaigns
        .listWikiPages(id)
        .then((rows) => {
          if (live) setPages((prev) => ({ ...prev, [id]: rows }))
        })
        .catch(() => {})
    }
    return () => {
      live = false
    }
  }, [linkedIds])
  const ordered = log.manual_order
    ? log.adventures
    : log.adventures.toSorted((a, b) => (a.number ?? 0) - (b.number ?? 0))
  const listRef = useJournalSort(readOnly, (group, from, to) => {
    if (group === null)
      onChange({ ...log, manual_order: true, adventures: moveItem(ordered, from, to) })
    else
      changeAdventure(group, (current) => ({
        ...current,
        entries: moveItem(current.entries, from, to),
      }))
  })
  const [adventureDraft, setAdventureDraft] = useState<{
    id?: string
    number: number | null
    title: string
  } | null>(null)
  const [error, setError] = useState('')
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const [editingGroup, setEditingGroup] = useState<string | null>(null)
  const [entryDrafts, setEntryDrafts] = useState<string[]>([])
  const closeEntryDraft = (id: string) =>
    setEntryDrafts((drafts) => drafts.filter((key) => key !== id))
  const changeAdventure = (id: string, update: (adventure: Adventure) => Adventure) =>
    onChange({
      ...log,
      adventures: log.adventures.map((adventure) =>
        adventure.id === id ? update(adventure) : adventure
      ),
    })
  const { ask, dialog } = useConfirmation(value, !readOnly)
  const remove = (name: string, action: () => void) =>
    ask({
      title: t('adventureLog.title'),
      message: t('adventureLog.confirmRemove', { name }),
      confirmLabel: t('common.delete'),
      onConfirm: action,
    })
  const adventureForm = adventureDraft && !readOnly && (
    <form
      className="adventure-form adventure-number-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (
          adventureDraft.number !== null &&
          (!Number.isSafeInteger(adventureDraft.number) ||
            adventureDraft.number < 1 ||
            adventureDraft.number > 1_000_000)
        ) {
          setError(t('adventureLog.invalidNumber'))
          return
        }
        if (
          adventureDraft.number !== null &&
          log.adventures.some(
            (item) => item.number === adventureDraft.number && item.id !== adventureDraft.id
          )
        ) {
          setError(t('adventureLog.duplicateNumber'))
          return
        }
        const id = adventureDraft.id ?? uid()
        const adventure: Adventure = {
          id,
          campaign_id:
            log.adventures.find((item) => item.id === id)?.campaign_id ??
            (adventureDraft.id ? '' : campaignId || ''),
          number: adventureDraft.number,
          title: adventureDraft.title.trim(),
          entries: log.adventures.find((item) => item.id === id)?.entries ?? [],
        }
        onChange({
          ...log,
          adventures: adventureDraft.id
            ? log.adventures.map((item) => (item.id === id ? adventure : item))
            : [...log.adventures, adventure],
        })
        setOpened((previous) => new Set(previous).add(id))
        setAdventureDraft(null)
        setError('')
      }}
    >
      <div className="adventure-form-fields">
        <label>
          {t('adventureLog.number')}
          <input
            style={fieldInput}
            type="number"
            min={1}
            max={1_000_000}
            value={adventureDraft.number ?? ''}
            onChange={(event) =>
              setAdventureDraft({
                ...adventureDraft,
                number: event.target.value === '' ? null : event.target.valueAsNumber,
              })
            }
          />
        </label>
        <label>
          {t('adventureLog.adventureTitle')}
          <input
            style={fieldInput}
            maxLength={160}
            autoFocus
            value={adventureDraft.title}
            onChange={(event) =>
              setAdventureDraft({ ...adventureDraft, title: event.target.value })
            }
          />
        </label>
      </div>
      {error && (
        <p role="alert" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}
      <div className="adventure-actions">
        <button type="submit" style={goldBtn}>
          {t('adventureLog.save')}
        </button>
        <button
          type="button"
          style={ghostBtn}
          onClick={() => {
            setAdventureDraft(null)
            setError('')
          }}
        >
          {t('adventureLog.cancel')}
        </button>
      </div>
    </form>
  )
  return (
    <section className="adventure-log" aria-label={t('adventureLog.title')}>
      {dialog}
      <div className={wealth ? 'adventure-layout adventure-layout-inventory' : 'adventure-layout'}>
        <section className="adventure-notes" aria-label={t('adventureLog.notes')}>
          <div className="adventure-section-bar">
            <h2>
              <LuBookOpen aria-hidden="true" />
              {t('adventureLog.notes')}
            </h2>
            {!readOnly && (
              <button
                type="button"
                style={goldBtn}
                disabled={Boolean(adventureDraft)}
                onClick={() => {
                  setError('')
                  setAdventureDraft({
                    number: Math.min(
                      1_000_000,
                      Math.max(0, ...log.adventures.map((item) => item.number ?? 0)) + 1
                    ),
                    title: '',
                  })
                }}
              >
                <LuPlus size={15} />
                {t('adventureLog.newAdventure')}
              </button>
            )}
          </div>
          {!adventureDraft?.id && adventureForm}
          {!log.adventures.length && !adventureDraft && (
            <div className="adventure-empty">
              <p>{t('adventureLog.emptyAdventures')}</p>
            </div>
          )}
          <div ref={listRef} className="adventure-list">
            {ordered.map((adventure) => {
              const name =
                adventure.number === null
                  ? adventure.title || t('adventureLog.untitled')
                  : t('adventureLog.adventureNumber', { number: adventure.number })
              const related =
                adventure.campaign_id && campaignNames[adventure.campaign_id]
                  ? adventure.campaign_id
                  : undefined
              const addingEntry = entryDrafts.includes(adventure.id)
              return (
                <details
                  key={adventure.id}
                  open={opened.has(adventure.id)}
                  className="adventure-session"
                  data-group={adventure.id}
                  onToggle={(event) => {
                    const open = event.currentTarget.open
                    setOpened((previous) => {
                      const next = new Set(previous)
                      if (open) next.add(adventure.id)
                      else next.delete(adventure.id)
                      return next
                    })
                  }}
                >
                  <summary>
                    <LuChevronRight className="adventure-chevron" size={16} aria-hidden="true" />
                    <span className="adventure-session-title">
                      {name}
                      {adventure.number !== null && adventure.title ? ` · ${adventure.title}` : ''}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
                      {related && campaignNames[related] && (
                        <span
                          title={campaignNames[related]}
                          style={{
                            maxWidth: 'min(25vw, 14em)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            color: 'var(--text-muted)',
                            fontSize: 12,
                          }}
                        >
                          {campaignNames[related]}
                        </span>
                      )}
                      <span className="adventure-count">
                        {t('adventureLog.entryCount', { count: adventure.entries.length })}
                      </span>
                    </span>
                  </summary>
                  <div className="adventure-session-content">
                    {!readOnly && (
                      <div className="adventure-session-tools">
                        <button
                          type="button"
                          style={ghostBtn}
                          disabled={addingEntry}
                          onClick={() => setEntryDrafts((drafts) => [...drafts, adventure.id])}
                        >
                          <LuPlus size={14} />
                          {t('adventureLog.addEntry')}
                        </button>
                        {linking === adventure.id && (
                          <select
                            autoFocus
                            aria-label="链接战役"
                            style={{ ...ghostBtn, maxWidth: '45%' }}
                            value={related || ''}
                            onBlur={() => setLinking(undefined)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setLinking(undefined)
                            }}
                            onChange={(e) => {
                              const id = e.target.value
                              changeAdventure(adventure.id, (a) => ({ ...a, campaign_id: id }))
                              setLinking(undefined)
                            }}
                          >
                            <option value="">不关联战役</option>
                            {Object.entries(campaignNames).map(([id, label]) => (
                              <option key={id} value={id}>
                                {label}
                              </option>
                            ))}
                          </select>
                        )}
                        <AdventureActions
                          link={() => setLinking(adventure.id)}
                          name={name}
                          editing={editingGroup === adventure.id}
                          canEdit={!adventureDraft}
                          canDelete={adventureDraft?.id !== adventure.id}
                          toggleEntries={() =>
                            setEditingGroup((current) =>
                              current === adventure.id ? null : adventure.id
                            )
                          }
                          edit={() => {
                            setAdventureDraft({
                              id: adventure.id,
                              number: adventure.number,
                              title: adventure.title,
                            })
                            setError('')
                          }}
                          remove={() =>
                            remove(name, () => {
                              closeEntryDraft(adventure.id)
                              onChange({
                                ...log,
                                adventures: log.adventures.filter(
                                  (item) => item.id !== adventure.id
                                ),
                              })
                            })
                          }
                        />
                      </div>
                    )}
                    {adventureDraft?.id === adventure.id && adventureForm}
                    {!adventure.entries.length && !addingEntry && (
                      <p className="adventure-muted">{t('adventureLog.emptyEntries')}</p>
                    )}
                    {addingEntry && !readOnly && (
                      <CharacterAdventureRecord
                        key={`new-${adventure.id}`}
                        title=""
                        body=""
                        initiallyEditing
                        readOnly={false}
                        campaignId={related}
                        pages={related ? (pages[related] ?? []) : []}
                        onCancel={() => closeEntryDraft(adventure.id)}
                        onSave={(title, body) => {
                          const entry: AdventureEntry = {
                            id: uid(),
                            title,
                            body,
                          }
                          changeAdventure(adventure.id, (current) => ({
                            ...current,
                            entries: [...current.entries, entry],
                          }))
                          closeEntryDraft(adventure.id)
                        }}
                      />
                    )}
                    {adventure.entries.map((entry, index) => (
                      <CharacterAdventureRecord
                        key={entry.id}
                        entryId={entry.id}
                        position={index + 1}
                        total={adventure.entries.length}
                        onMove={(delta) => {
                          const target = adventure.entries[index + delta]
                          if (!target) return
                          changeAdventure(adventure.id, (current) => ({
                            ...current,
                            entries: moveItem(current.entries, entry.id, target.id),
                          }))
                        }}
                        {...entry}
                        readOnly={readOnly || editingGroup !== adventure.id}
                        campaignId={related}
                        pages={related ? (pages[related] ?? []) : []}
                        onSave={(title, body) =>
                          changeAdventure(adventure.id, (current) => ({
                            ...current,
                            entries: current.entries.map((item) =>
                              item.id === entry.id ? { ...item, title, body } : item
                            ),
                          }))
                        }
                        onDelete={() =>
                          remove(entry.title || t('adventureLog.record'), () =>
                            changeAdventure(adventure.id, (current) => ({
                              ...current,
                              entries: current.entries.filter((item) => item.id !== entry.id),
                            }))
                          )
                        }
                      />
                    ))}
                  </div>
                </details>
              )
            })}
          </div>
        </section>
        {wealth && (
          <div className="adventure-inventory">
            <div className="adventure-section-bar">
              <h2>
                <LuBackpack aria-hidden="true" />
                {t('adventureLog.inventory')}
              </h2>
            </div>
            {wealth}
          </div>
        )}
      </div>
    </section>
  )
}
