import { StartFrom } from './HostStartFrom'
import { useState, useEffect, useLayoutEffect, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { LuScroll, LuCheck, LuChevronDown, LuPlus } from 'react-icons/lu'
import { campaigns, type ApiError } from '../../api'
import { useAuth } from '../../context/AuthContext'
import { useUISettings } from '../../context/UISettingsContext'
import { campaignLabel } from './campaignLabel'
import LoadError from '../LoadError'
import useExitPresence from '../../hooks/useExitPresence'
import useAnchoredMenu from '../../hooks/useAnchoredMenu'
import useMenuKeyboard from '../../hooks/useMenuKeyboard'

type Campaign = Awaited<ReturnType<typeof campaigns.list>>[number]

interface AddToCampaignButtonProps {
  resourceTitle?: string
  resourceType: string
  resourceId: string
  style?: CSSProperties
}

export default function AddToCampaignButton({
  resourceType,
  resourceTitle,
  resourceId,
  style,
}: AddToCampaignButtonProps) {
  const { t } = useTranslation()
  const user = useAuth()?.user
  const { hide_campaigns } = useUISettings()
  const [open, setOpen] = useState(false)
  const mounted = useExitPresence(open)
  const [list, setList] = useState<Campaign[] | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [addError, setAddError] = useState('')
  const [unknown, setUnknown] = useState<Set<string>>(new Set())
  const [added, setAdded] = useState<Set<string>>(new Set())
  const [failed, setFailed] = useState('')
  const [attempt, retry] = useState(0)
  const [loading, setLoading] = useState(false)
  const {
    triggerRef: btnRef,
    panelRef: menuRef,
    style: position,
    place,
  } = useAnchoredMenu(mounted, { align: 'left', maxHeight: 320 })
  // Said once a campaign is added; the item's own "Added" may not be re-read.
  const [announcement, setAnnouncement] = useState('')
  // Arrow keys through the campaigns, Esc or Tab to close back onto the button.
  useMenuKeyboard(open, menuRef, btnRef, () => setOpen(false))
  useLayoutEffect(() => {
    if (open) place()
  }, [open, list, loading, addError, place])

  // Load campaigns and figure out which already contain this resource
  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setFailed('')
    setList(null)
    campaigns
      .list()
      .then(async (all) => {
        if (!active) return
        // Only campaigns the user owns
        const owned = all.filter((c) => c.owner_id === user?.id)
        setList(owned)

        // For each campaign, check resources to see if this is already linked
        const unchecked = new Set<string>()
        const alreadyAdded = new Set<string>()
        await Promise.all(
          owned.map((c) =>
            campaigns
              .listResources(c.id)
              .then((resources) => {
                const found = resources.some(
                  (r) => r.resource_type === resourceType && r.resource_id === resourceId
                )
                if (found) alreadyAdded.add(c.id)
              })
              .catch(() => {
                unchecked.add(c.id)
              })
          )
        )
        if (active) {
          setAdded(alreadyAdded)
          setUnknown(unchecked)
        }
      })
      .catch((error) => {
        if (active) setFailed(error?.status === 403 ? 'common.accessDenied' : 'common.loadFailed')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, resourceType, resourceId, user?.id, attempt])

  // The campaigns arrive after the menu opens, too late for the menu's own
  // focus-on-open; move onto the first one once they have, unless the user has
  // already gone somewhere.
  useEffect(() => {
    if (!open || loading) return
    const menu = menuRef.current
    const active = document.activeElement
    if (
      menu &&
      (!active || active === document.body || active === btnRef.current || active === menu)
    ) {
      ;(menu.querySelector<HTMLElement>('[role="menuitem"]') ?? menu).focus()
    }
  }, [open, loading, list, btnRef, menuRef])

  const openMenu = () => {
    setList(null)
    setFailed('')
    setAddError('')
    setOpen(true)
  }

  const handleAdd = async (campaignId: string) => {
    if (pending || added.has(campaignId)) return
    setPending(campaignId)
    setAddError('')
    try {
      await campaigns.addResource(campaignId, {
        resource_type: resourceType,
        resource_id: resourceId,
        visibility: 'gm',
      })
      setAdded((prev) => new Set([...prev, campaignId]))
      const name = list?.find((c) => c.id === campaignId)?.name ?? ''
      setAnnouncement(t('a11y.campaign.addedTo', { name }))
    } catch (err) {
      if ((err as ApiError).status === 409) {
        setAdded((prev) => new Set([...prev, campaignId]))
      } else {
        setAddError((err as ApiError).message || t('common.error'))
      }
    } finally {
      setPending(null)
    }
  }

  // Render nothing when campaigns are hidden. Placed after all hooks so they run
  // unconditionally on every render (React rules of hooks).
  if (hide_campaigns) return null
  if (resourceType === 'book' && user?.role === 'admin') return <StartFrom id={resourceId} image resourceTitle={resourceTitle} />

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={openMenu}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('resources.addToCampaign')}
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          color: 'var(--text-dim)',
          borderRadius: 4,
          padding: '4px 10px',
          fontSize: 14,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          cursor: 'pointer',
          ...style,
        }}
      >
        <LuScroll size={13} />
        {t('resources.addToCampaign')}
        <LuChevronDown size={11} style={{ opacity: 0.6 }} />
      </button>

      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>

      {mounted && (
        <>
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
            inert={!open}
            onClick={() => {
              setOpen(false)
              btnRef.current?.focus()
            }}
          />
          <div
            ref={menuRef}
            role="menu"
            className="grimoire-popover"
            inert={!open}
            tabIndex={-1}
            aria-label={t('resources.addToCampaign')}
            style={{
              ...position,
              display: 'flex',
              flexDirection: 'column',
              zIndex: 9999,
              background: 'var(--bg-panel)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              boxShadow: '0 8px 24px var(--shadow)',
              width: 'min(300px, 100vw - 16px)',
              padding: 6,
            }}
          >
            <div
              style={{
                flexShrink: 0,
                color: 'var(--text-dim)',
                fontSize: 13,
                padding: '6px 8px 10px',
                lineHeight: 1.5,
                overflowWrap: 'anywhere',
                borderBottom: '1px solid var(--border)',
              }}
            >
              {resourceTitle && (
                <div
                  style={{
                    color: 'var(--text)',
                    fontWeight: 600,
                    maxHeight: 'min(65px, 15dvh)',
                    overflowY: 'auto',
                  }}
                >
                  {resourceTitle}
                </div>
              )}
              {t('addToCampaign.immediate')}
            </div>
            {addError && (
              <div
                role="alert"
                style={{
                  color: 'var(--danger)',
                  padding: 8,
                  maxHeight: 'min(65px, 20dvh)',
                  overflowY: 'auto',
                  flexShrink: 0,
                  overflowWrap: 'anywhere',
                }}
              >
                {addError}
              </div>
            )}

            {loading && (
              <div style={{ padding: '10px 8px', fontSize: 13, color: 'var(--text-muted)' }}>
                {t('common.loading')}
              </div>
            )}

            {!loading && failed && (
              <LoadError
                message={t(failed)}
                compact
                menu
                onRetry={() => {
                  menuRef.current?.focus()
                  retry((n) => n + 1)
                }}
              />
            )}
            {!loading && list?.length === 0 && (
              <div style={{ padding: '10px 8px', fontSize: 13, color: 'var(--text-muted)' }}>
                {t('resources.noCampaigns')}
              </div>
            )}

            {!loading && list && list.length > 0 && (
              <div style={{ minHeight: 0, overflowY: 'auto', padding: 3, margin: -3 }}>
                {list.some((c) => unknown.has(c.id) && !added.has(c.id)) && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!!pending}
                    style={{
                      background: 'var(--bg-card)',
                      color: 'var(--text)',
                      border: '1px solid var(--border-control)',
                      borderRadius: 6,
                      padding: '6px 10px',
                      width: '100%',
                      cursor: 'pointer',
                    }}
                    onClick={() => {
                      menuRef.current?.focus()
                      retry((n) => n + 1)
                    }}
                  >
                    {t('common.tryAgain')}
                  </button>
                )}
                {list.map((c) => {
                  const isAdded = added.has(c.id)
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="menuitem"
                      aria-busy={pending === c.id || undefined}
                      aria-description={isAdded ? undefined : t('addToCampaign.immediate')}
                      onClick={() => void handleAdd(c.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        width: '100%',
                        background: isAdded ? 'var(--bg-deep)' : 'transparent',
                        border: 'none',
                        borderRadius: 7,
                        cursor: isAdded ? 'default' : 'pointer',
                        textAlign: 'left',
                      }}
                      onMouseEnter={(e) => {
                        if (!isAdded) e.currentTarget.style.background = 'var(--bg-card)'
                      }}
                      onMouseLeave={(e) => {
                        if (!isAdded) e.currentTarget.style.background = 'transparent'
                      }}
                    >
                      <div
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 7,
                          flexShrink: 0,
                          background: 'var(--bg-deep)',
                          border: '1px solid var(--border)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: isAdded ? 'var(--gold)' : 'var(--text-muted)',
                        }}
                      >
                        {isAdded ? <LuCheck size={13} /> : <LuPlus size={13} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 500,
                            overflowWrap: 'anywhere',
                            color: isAdded ? 'var(--text-muted)' : 'var(--text)',
                          }}
                        >
                          {campaignLabel(c, list)}
                        </div>
                        {!isAdded && unknown.has(c.id) && (
                          <div
                            role="status"
                            style={{ fontSize: 13, color: 'var(--gold)', overflowWrap: 'anywhere' }}
                          >
                            {t('addToCampaign.unverified')}
                          </div>
                        )}
                        {c.gm_title && (
                          <div
                            style={{
                              fontSize: 11,
                              color: 'var(--text-muted)',
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {c.gm_title}
                          </div>
                        )}
                      </div>
                      {pending === c.id && t('common.loading')}
                      {isAdded && (
                        <span style={{ fontSize: 11, color: 'var(--gold)', flexShrink: 0 }}>
                          {t('resources.added')}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}
    </>
  )
}
