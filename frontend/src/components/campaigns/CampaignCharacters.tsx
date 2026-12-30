import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Crew, label, type PartyAction, type PartyControls } from './crew'
import CharacterChoice from './CharacterChoice'
import useExitPresence from '../../hooks/useExitPresence'
import './characterPicker.css'
import { LuBackpack, LuPlus, LuSwords, LuUserRound, LuContact } from 'react-icons/lu'
import { characters as charactersApi } from '../../api'
import Spinner from '../Spinner'
import AnchoredPopover from './AnchoredPopover'
import AttachCharacterPicker from './AttachCharacterPicker'
import CharacterToken from './CharacterToken'
import CampaignCharacterGroup from './CampaignCharacterGroup'
import { groupByOwner } from './campaignCharacterGroups'
import type { CampaignCharacter } from './campaignCharacterGroups'

interface Props {
  campaignId: string
  /** The campaign's owner - its GM, or the player of a personal campaign. */
  ownerId?: string | null
  viewerId?: string | null
  /** Whether the viewer may bring one of their own characters to the table. */
  canAdd: boolean
  partyAction?: PartyAction | null
  partyControls?: RefObject<PartyControls | null>
  /** The card's frame, so the page lays it out like its other cards. */
  style?: CSSProperties
  /**
   * A personal campaign's owner token. The owner has no membership, so their
   * token is kept on the campaign, and this card - where their characters
   * are - is where it shows.
   */
  ownerToken?: {
    name: string
    hasToken: boolean
    canEdit: boolean
    tokenEditable?: boolean
    onChanged?: () => void
  }
}

/**
 * The characters played in a campaign, grouped under their players (issue #562).
 *
 * A character joins a campaign from its own sheet, or from here. The GM's own
 * sheets - NPCs, or a solo game's party - sit with everyone else's, so a
 * GM-only campaign has somewhere to keep them. Each player's retired and fallen
 * characters fold away under the one they play now.
 *
 * Nothing renders for a viewer who has no characters to see and none to add.
 */
export default function CampaignCharacters({
  campaignId,
  ownerId,
  viewerId,
  canAdd,
  partyAction,
  partyControls,
  style,
  ownerToken,
}: Props) {
  const { t } = useTranslation()
  const [characters, setCharacters] = useState<CampaignCharacter[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [sheetless, setSheetless] = useState(false)
  const mounted = useExitPresence(adding)
  const guests = partyAction?.members.filter((m) => m.schema_ref === 'guest') ?? []
  const addBtnRef = useRef<HTMLButtonElement>(null)

  const load = useCallback(() => {
    charactersApi
      .list({ campaign_id: campaignId })
      .then((result) => {
        setCharacters(result.characters || [])
        setError(null)
      })
      .catch((e: Error) => setError(e.message))
  }, [campaignId])

  useEffect(() => {
    load()
  }, [load])

  const closePicker = useCallback(() => setAdding(false), [])

  if (characters === null && !error && !guests.length) {
    return canAdd ? (
      <div style={{ ...style, display: 'flex', justifyContent: 'center' }}>
        <Spinner size={20} />
      </div>
    ) : null
  }
  if (!error && characters?.length === 0 && !canAdd && !guests.length && !ownerToken?.hasToken)
    return null

  const groups = groupByOwner(characters || [], { gmId: ownerId, viewerId })

  return (
    <div style={style}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 18,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 18 }}>
          <h2
            style={{ fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <LuSwords size={15} aria-hidden="true" /> {t('campaignCharacters.title')}
          </h2>
          {partyAction?.open && partyAction.members.length > 0 && (
            <button
              type="button"
              className="character-party-action"
              aria-haspopup="dialog"
              onClick={partyAction.open}
            >
              <LuBackpack size={15} aria-hidden="true" />
              {t('desk.bag')}
              <span>{partyAction.members.length}</span>
            </button>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          {ownerToken && (ownerToken.hasToken || ownerToken.canEdit) ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {t('campaignCharacters.yourToken')}
              </span>
              <CharacterToken
                campaignId={campaignId}
                memberId={null}
                name={ownerToken.name}
                hasToken={ownerToken.hasToken}
                tokenEditable={ownerToken.tokenEditable}
                canEdit={ownerToken.canEdit}
                onChanged={ownerToken.onChanged}
              />
            </div>
          ) : null}
          {canAdd ? (
            <button
              ref={addBtnRef}
              type="button"
              onClick={() => {
                if (!adding) setSheetless(false)
                setAdding((open) => !open)
              }}
              aria-haspopup="dialog"
              aria-expanded={adding}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 10px',
                minHeight: 38,
                background: 'var(--bg-deep)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                color: 'var(--text-dim)',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              <LuPlus size={12} aria-hidden="true" /> {t('campaignCharacters.add')}
            </button>
          ) : null}
        </div>
      </div>

      {mounted ? (
        <AnchoredPopover
          anchorRef={addBtnRef}
          className="character-picker grimoire-popover"
          closing={!adding}
          onClose={closePicker}
          label={t('campaignCharacters.add')}
        >
          {partyControls && (
            <div
              className="character-picker-modes"
              role="group"
              aria-label={t('campaignCharacters.add')}
            >
              <button type="button" aria-pressed={!sheetless} onClick={() => setSheetless(false)}>
                <LuContact />
                {t('desk.withSheet')}
              </button>
              <button type="button" aria-pressed={sheetless} onClick={() => setSheetless(true)}>
                <LuUserRound />
                {t('desk.noSheet')}
              </button>
            </div>
          )}
          {partyControls && sheetless ? (
            <Crew.Provider
              value={{
                members: [],
                register: (member) =>
                  partyControls.current?.register(member) ?? Promise.resolve(false),
              }}
            >
              <CharacterChoice title="" onlyAdd value="" onChange={closePicker} />
            </Crew.Provider>
          ) : (
            <AttachCharacterPicker
              compact={!!partyControls}
              campaignId={campaignId}
              onAttached={() => {
                setAdding(false)
                load()
                partyControls?.current?.refresh()
              }}
            />
          )}
        </AnchoredPopover>
      ) : null}

      {error ? (
        <div role="alert" style={{ fontSize: 13, color: 'var(--danger)' }}>
          {error}
        </div>
      ) : characters === null ? (
        <Spinner size={20} />
      ) : groups.length === 0 && !guests.length ? (
        <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
          {t('campaignCharacters.empty')}
        </div>
      ) : (
        groups.map((group) => (
          <CampaignCharacterGroup
            key={group.userId}
            group={group}
            isViewer={!!viewerId && group.userId === viewerId}
          />
        ))
      )}
      {guests.length > 0 && (
        <div className="character-guests">
          <span>{t('desk.sheetless')}</span>
          {guests.map((member) => (
            <span key={member.id}>
              <LuUserRound size={14} />
              {label(member, guests)}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
