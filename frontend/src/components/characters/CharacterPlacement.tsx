import AnchoredPopover from '../campaigns/AnchoredPopover'
import { LuChevronDown } from 'react-icons/lu'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { characters as charactersApi } from '../../api'
import type { BodyOf, Schema } from '../../api'
import useCharacterCampaigns from './useCharacterCampaigns'
import { CHARACTER_STATUSES, statusLabel } from './characterStatus'

export const selectStyle = {
  fontSize: 13,
  padding: '3px 6px',
  background: 'var(--bg-card)',
  border: '1px solid var(--border-control)',
  borderRadius: 6,
  color: 'var(--text-dim)',
  maxWidth: 220,
}

/**
 * Which campaign a character is played in, and where they stand in it.
 *
 * A player can have several characters in one campaign - when one falls, they
 * roll the next - so the old sheet is marked rather than deleted: "dead" or
 * "retired" keeps it readable beside its successor.
 *
 * Read-only for a party member's sheet, where it is just the two labels.
 */
type Character = Schema<'CharacterDetail'>

export interface CharacterPlacementProps {
  afterCampaign?: React.ReactNode
  character: Pick<
    Character,
    'id' | 'status' | 'campaign_id' | 'campaign_name' | 'campaign_ids' | 'campaign_names'
  >
  readOnly?: boolean
  onChanged: (updated: Character) => void
  onError: (message: string) => void
}

export default function CharacterPlacement({
  afterCampaign,
  character,
  readOnly,
  onChanged,
  onError,
}: CharacterPlacementProps) {
  const { t } = useTranslation()
  const campaigns = useCharacterCampaigns({ enabled: !readOnly })
  const [busy, setBusy] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const status = character.status || 'active'

  if (readOnly) {
    return (
      <>
        {character.campaign_name ? <span>· {character.campaign_name}</span> : null}
        {afterCampaign}
        {status !== 'active' ? <span>· {statusLabel(t, status)}</span> : null}
      </>
    )
  }

  const save = async (patch: BodyOf<'/characters/{character_id}', 'put'>) => {
    setBusy(true)
    try {
      onChanged(await charactersApi.update(character.id, patch))
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // The character's own campaign stays selectable even when the list does not
  // carry it (an archived campaign is left out of the list by default).
  const options: { id: string; name: string }[] = [...campaigns]
  if (character.campaign_id && !options.some((c) => c.id === character.campaign_id)) {
    options.push({ id: character.campaign_id, name: character.campaign_name || '…' })
  }

  const joined = character.campaign_ids ?? (character.campaign_id ? [character.campaign_id] : [])
  for (const id of joined) {
    if (!options.some((c) => c.id === id))
      options.push({ id, name: character.campaign_names?.[id] || '…' })
  }
  return (
    <>
      <button
        type="button"
        className="campaign-placement-trigger"
        ref={anchor}
        aria-label={t('characters.campaign')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{
          ...selectStyle,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          lineHeight: 1,
        }}
      >
        {character.campaign_id && (
          <span
            aria-hidden="true"
            style={{
              flexShrink: 0,
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: 'currentColor',
            }}
          />
        )}
        <span
          style={{
            flex: 1,
            textAlign: 'left',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {character.campaign_id
            ? character.campaign_name ||
              options.find((c) => c.id === character.campaign_id)?.name ||
              '…'
            : t('characters.noCampaign')}
        </span>
        <LuChevronDown size={14} style={{ flexShrink: 0 }} />
      </button>
      {open && (
        <AnchoredPopover
          anchorRef={anchor}
          className="character-placement-popover"
          width={260}
          label={t('characters.campaign')}
          onClose={() => setOpen(false)}
        >
          <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>
            {!options.length && t('characters.noCampaign')}
            {!!options.length && (
              <div style={{ padding: '8px 10px', color: 'var(--text-dim)', fontSize: 13 }}>
                {t(joined.length ? 'campaignCharacters.placement' : 'campaignCharacters.firstJoin')}
              </div>
            )}
            {options.map(({ id, name }) => {
              const label = options.some(x=>x.id!==id && x.name===name) ? name+' · '+id.slice(-6) : name
              const active = id === character.campaign_id
              const selected = joined.includes(id)
              const toggle = () => {
                const ids = selected ? joined.filter((cid) => cid !== id) : [...joined, id]
                void save(selected
                  ? { campaign_ids: ids, campaign_id: ids[0] || '', expected_campaign_ids: joined }
                  : { join_campaign_id: id })
              }
              return (
                <div key={id} style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    aria-label={label}
                    title={t(selected ? 'campaignCharacters.leave' : 'campaignCharacters.join')}
                    className="campaign-placement-option"
                    disabled={busy}
                    onClick={toggle}
                    style={{
                      color: active ? 'var(--gold)' : 'var(--text-dim)',
                      width: 44,
                      minHeight: 44,
                      fontSize: 17,
                    }}
                  >
                    {active ? '●' : selected ? '◐' : '○'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={active}
                    disabled={busy}
                    className="campaign-placement-option"
                    title={t(active ? 'campaignCharacters.primary' : 'campaignCharacters.makePrimary')}
                    style={{ flex: 1, textAlign: 'left', overflowWrap: 'anywhere' }}
                    onClick={() => {
                      if (!active)
                        void save({
                          campaign_id: id,
                          expected_campaign_ids: joined,
                          campaign_ids: selected ? joined : [...joined, id],
                        })
                      setOpen(false)
                    }}
                  >
                    {label}
                  </button>
                </div>
              )
            })}
          </div>
        </AnchoredPopover>
      )}
      {afterCampaign}
      <select
        value={status}
        onChange={(e) => void save({ status: e.target.value })}
        disabled={busy}
        aria-label={t('characters.status')}
        title={t('characters.statusHelp')}
        style={selectStyle}
      >
        {CHARACTER_STATUSES.map((value) => (
          <option key={value} value={value}>
            {statusLabel(t, value)}
          </option>
        ))}
      </select>
    </>
  )
}
