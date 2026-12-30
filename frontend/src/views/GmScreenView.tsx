import CharacterDialog from '../components/characters/CharacterDialog'
import CombatReferences from '../components/gmScreen/CombatReferences'
import DeskEncounter, { type EncounterProps } from '../components/campaigns/DeskEncounter'
import '../components/gmScreen/encounter.css'
import Floating from '../components/Floating'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  LuBed,
  LuSwords,
  LuChevronLeft,
  LuClapperboard,
  LuCopy,
  LuDownload,
  LuFlagTriangleRight,
  LuLayoutGrid,
  LuPackage,
  LuPlus,
  LuUpload,
} from 'react-icons/lu'
import { campaigns, gmScreen, type Schema } from '../api'
import BetaBadge from '../components/BetaBadge'
import Spinner from '../components/Spinner'
import { emptyState, ghostBtn, goldBtn } from '../components/characters/characterStyles'
import CopyBoardDialog from '../components/gmScreen/CopyBoardDialog'
import GmBoard from '../components/gmScreen/GmBoard'
import GmMenu from '../components/gmScreen/GmMenu'
import GmPanel from '../components/gmScreen/GmPanel'
import PresetDialog from '../components/gmScreen/PresetDialog'
import { GmScreenContext } from '../components/gmScreen/gmScreenContext'
import { STARTER_BOARD } from '../components/gmScreen/kinds'
import { PANEL_KINDS, type PanelKind } from '../components/gmScreen/types'
import useGmScreen from '../components/gmScreen/useGmScreen'
import { useAuth } from '../context/AuthContext'
import usePageTitle from '../hooks/usePageTitle'

type Dialog = 'copy' | 'presets' | null
type Scope = 'scene' | 'session' | 'rest'

const RESET_ICONS: Record<Scope, typeof LuBed> = {
  scene: LuClapperboard,
  session: LuFlagTriangleRight,
  rest: LuBed,
}

/**
 * A campaign's GM screen (issue #764): the GM's own board of tools - the party
 * at a glance, Fear and countdowns, the turn order, pinned notes. Only the
 * campaign's GM reaches it; the players never see it.
 */
export default function GmScreenView({
  encounter,
}: { encounter?: Omit<EncounterProps, 'gm' | 'select' | 'selected'> } = {}) {
  const [selected, select] = useState('')
  const [combat, switchMode] = useState(!!encounter)
  const { t } = useTranslation()
  const params = useParams()
  const campaignId = encounter?.cid ?? params.campaignId ?? ''
  const { user } = useAuth()!
  const [campaign, setCampaign] = useState<Schema<'CampaignOut'> | null>(null)
  const [loadError, setLoadError] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [confirmReset, askReset] = useState<Scope>()
  const [status, setStatus] = useState('')
  const importRef = useRef<HTMLInputElement>(null)
  const screen = useGmScreen(campaignId)
  const { panels, replace } = screen

  usePageTitle(!encounter && campaign ? t('gmScreen.pageTitle', { name: campaign.name }) : null)

  useEffect(() => {
    campaigns
      .get(campaignId)
      .then(setCampaign)
      .catch((e: Error) => setLoadError(e.message))
  }, [campaignId])

  const context = useMemo(
    () => ({ campaignId, party: screen.party, setCharacterValue: screen.setCharacterValue }),
    [campaignId, screen.party, screen.setCharacterValue]
  )

  if (loadError) {
    return (
      <div role="alert" style={{ padding: 40, textAlign: 'center', color: 'var(--danger)' }}>
        {loadError}
      </div>
    )
  }
  if (!campaign) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}>
        <Spinner size={28} />
      </div>
    )
  }
  if (campaign.owner_id !== user?.id) {
    return (
      <div role="alert" style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)' }}>
        {t('gmScreen.gmOnly')}
      </div>
    )
  }

  const kindTitle = (kind: PanelKind) => t(`gmScreen.kinds.${kind}`)
  const hasPanels = !!panels?.length

  const startBasic = async () => {
    try {
      replace(await gmScreen.importBoard(campaignId, STARTER_BOARD(kindTitle), true))
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  const exportBoard = async () => {
    let document
    try {
      document = await gmScreen.exportBoard(campaignId)
    } catch (e) {
      setStatus((e as Error).message)
      return
    }
    const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = window.document.createElement('a')
    link.href = url
    link.download = `${campaign.name.replace(/[^\w.-]+/g, '-') || 'gm-screen'}.gm-screen.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const importBoard = async (file: File) => {
    try {
      const document = JSON.parse(await file.text())
      const replaceBoard = !hasPanels || window.confirm(t('gmScreen.board.importReplace'))
      replace(await gmScreen.importBoard(campaignId, document, replaceBoard))
      setStatus(t('gmScreen.board.imported'))
    } catch (e) {
      setStatus(e instanceof SyntaxError ? t('gmScreen.board.notJson') : (e as Error).message)
    }
  }

  const reset = async (scope: Scope) => {
    setStatus('')
    // A failed reset is reported by the hook's alert; saying "done" beside it
    // would contradict it.
    if (await screen.reset(scope)) setStatus(t(`gmScreen.resets.done.${scope}`))
  }

  const toolbarBtn = { ...ghostBtn, padding: '7px 12px' }

  return (
    <GmScreenContext.Provider value={context}>
      <CombatReferences module={encounter?.module} roster={encounter?.roster}>
        <div className="fade-in gm-workspace" style={{ padding: encounter ? 0 : 24 }}>
          {!encounter && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                marginBottom: 16,
                flexWrap: 'wrap',
              }}
            >
              <Link
                to={`/campaigns/${campaignId}/overview`}
                style={{ ...toolbarBtn, textDecoration: 'none' }}
              >
                <LuChevronLeft size={14} aria-hidden="true" /> {t('gmScreen.back')}
              </Link>
              <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>
                {t('gmScreen.heading')}
                <BetaBadge style={{ marginRight: 2 }} />
                <span
                  style={{
                    fontSize: 15,
                    fontWeight: 400,
                    color: 'var(--text-muted)',
                    marginLeft: 10,
                  }}
                >
                  {campaign.name}
                </span>
              </h1>
            </div>
          )}
          <div className="gm-modes">
            <button type="button" aria-pressed={combat} onClick={() => switchMode(true)}>
              <LuSwords />
              {t('desk.battleView')}
            </button>
            <button type="button" aria-pressed={!combat} onClick={() => switchMode(false)}>
              <LuLayoutGrid />
              {t('desk.boardView')}
            </button>
          </div>
          {combat ? (
            <DeskEncounter
              {...(encounter ?? { cid: campaignId, guests: [], roster: [], disabled: false })}
              gm={screen}
              selected={selected}
              select={select}
            />
          ) : (
            <div className="fade-in">
              {campaign.locked && (
                <p role="note" style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 0 }}>
                  {t('gmScreen.locked')}
                </p>
              )}

              <div
                role="toolbar"
                aria-label={t('gmScreen.toolbar')}
                style={{
                  display: 'flex',
                  gap: 8,
                  flexWrap: 'wrap',
                  marginBottom: 16,
                  alignItems: 'center',
                }}
              >
                <GmMenu
                  label={
                    <>
                      <LuPlus size={14} aria-hidden="true" /> {t('gmScreen.addTool')}
                    </>
                  }
                  buttonStyle={{ ...goldBtn, padding: '7px 12px' }}
                  items={PANEL_KINDS.map((kind) => ({
                    key: kind,
                    label: kindTitle(kind),
                    onSelect: () => void screen.addPanel(kind, kindTitle(kind)),
                  }))}
                />
                {panels && panels.length > 0 && (['scene', 'session', 'rest'] as Scope[]).map((scope) => {
                  const Icon = RESET_ICONS[scope]
                  return (
                    <button
                      key={scope}
                      type="button"
                      onClick={() =>
                        panels.some((p) => p.reset_scopes?.includes(scope))
                          ? askReset(scope)
                          : void reset(scope)
                      }
                      title={t(`gmScreen.resets.hint.${scope}`)}
                      aria-label={t(`gmScreen.resets.action.${scope}`)}
                      aria-description={t(`gmScreen.resets.hint.${scope}`)}
                      style={{ ...toolbarBtn, flexWrap: 'wrap', maxWidth: '100%' }}
                    >
                      <Icon size={14} aria-hidden="true" /> {t(`gmScreen.resets.action.${scope}`)}
                    </button>
                  )
                })}
                <GmMenu
                  label={
                    <>
                      <LuLayoutGrid size={14} aria-hidden="true" /> {t('gmScreen.board.menu')}
                    </>
                  }
                  buttonStyle={toolbarBtn}
                  items={[
                    {
                      key: 'presets',
                      label: t('gmScreen.board.presets'),
                      icon: <LuPackage size={14} aria-hidden="true" />,
                      onSelect: () => setDialog('presets'),
                    },
                    {
                      key: 'copy',
                      label: t('gmScreen.board.copy'),
                      icon: <LuCopy size={14} aria-hidden="true" />,
                      onSelect: () => setDialog('copy'),
                    },
                    {
                      key: 'export',
                      label: t('gmScreen.board.export'),
                      icon: <LuDownload size={14} aria-hidden="true" />,
                      onSelect: () => void exportBoard(),
                      disabled: !hasPanels,
                    },
                    {
                      key: 'import',
                      label: t('gmScreen.board.import'),
                      icon: <LuUpload size={14} aria-hidden="true" />,
                      onSelect: () => importRef.current?.click(),
                    },
                  ]}
                />
                <input
                  ref={importRef}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void importBoard(file)
                  }}
                />
              </div>

              <Floating text={status} />
              {screen.error && (
                <p role="alert" style={{ color: 'var(--danger)', fontSize: 13 }}>
                  {screen.error}{' '}
                  <button
                    type="button"
                    onClick={screen.clearError}
                    style={{ ...ghostBtn, padding: '2px 8px' }}
                  >
                    {t('gmScreen.dismiss')}
                  </button>
                </p>
              )}

              {panels === null ? (
                <Spinner size={24} />
              ) : panels.length === 0 ? (
                <div
                  style={{
                    ...emptyState,
                    border: '1px solid var(--border)',
                    borderRadius: 12,
                    background: 'var(--bg-card)',
                    padding: '44px 24px',
                    display: 'grid',
                    gap: 14,
                    justifyItems: 'center',
                    textAlign: 'center',
                  }}
                >
                  <div
                    aria-hidden="true"
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      background: 'color-mix(in srgb, var(--gold) 12%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--gold) 28%, transparent)',
                      color: 'var(--gold)',
                    }}
                  >
                    <LuLayoutGrid size={22} />
                  </div>
                  <p style={{ margin: 0, maxWidth: 460, color: 'var(--text-dim)', lineHeight: 1.65 }}>
                    {t('gmScreen.empty')}
                  </p>
                  <div
                    style={{
                      display: 'flex',
                      gap: 10,
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                      marginTop: 4,
                    }}
                  >
                    <button type="button" onClick={() => void startBasic()} style={goldBtn}>
                      {t('gmScreen.startBasic')}
                    </button>
                    <button type="button" onClick={() => setDialog('presets')} style={ghostBtn}>
                      {t('gmScreen.board.presets')}
                    </button>
                    <button type="button" onClick={() => setDialog('copy')} style={ghostBtn}>
                      {t('gmScreen.board.copy')}
                    </button>
                  </div>
                </div>
              ) : (
                <GmBoard
                  panels={panels}
                  onMove={(cells) => void screen.moveCells(cells)}
                  renderPanel={(panel, handles) => (
                    <GmPanel
                      panel={panel}
                      handles={handles}
                      onSave={(patch) => void screen.savePanel(panel.id, patch)}
                      onRemove={() => void screen.removePanel(panel.id)}
                    />
                  )}
                />
              )}

              {confirmReset && (
                <CharacterDialog
                  title={t('gmScreen.resets.action.' + confirmReset)}
                  maxWidth={480}
                  onClose={() => askReset(undefined)}
                >
                  {(close) => (
                    <div className="hosting-fields">
                      <strong>{t('desk.resetWarning')}</strong>
                      {panels
                        ?.filter((p) => p.reset_scopes?.includes(confirmReset))
                        .map((p) => (
                          <div key={p.id}>{p.title || t('gmScreen.kinds.' + p.kind)}</div>
                        ))}
                      <div className="hosting-actions">
                        <button style={ghostBtn} onClick={close}>
                          {t('common.cancel')}
                        </button>
                        <button
                          style={goldBtn}
                          onClick={() => {
                            void reset(confirmReset)
                            close()
                          }}
                        >
                          {t('gmScreen.resets.action.' + confirmReset)}
                        </button>
                      </div>
                    </div>
                  )}
                </CharacterDialog>
              )}
              {dialog === 'copy' && (
                <CopyBoardDialog
                  campaignId={campaignId}
                  hasPanels={hasPanels}
                  onCopied={replace}
                  onClose={() => setDialog(null)}
                />
              )}
              {dialog === 'presets' && (
                <PresetDialog
                  campaignId={campaignId}
                  hasPanels={hasPanels}
                  onApplied={replace}
                  onClose={() => setDialog(null)}
                />
              )}
            </div>
          )}
        </div>
      </CombatReferences>
    </GmScreenContext.Provider>
  )
}
