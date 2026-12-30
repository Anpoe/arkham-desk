import {
  icons,
  visibleSections,
  sidebarGroups,
  customLabels,
  type NavRoute,
} from '../lib/sidebarOrder'
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LuSettings, LuLogOut, LuEllipsis, LuX, LuChartColumn } from 'react-icons/lu'
import useExitPresence from '../hooks/useExitPresence'
import MoreItem, { moreItemStyle } from './MoreItem'
import StatsModal from './StatsModal'
import NavGroupHeader from './NavGroupHeader'
import type { Schema } from '../api'

export interface MobileSidebarProps {
  /** The signed-in user; only the role is read. */
  user: { role?: string | null; guest_scope?: string | null } | null
  onLogout?: () => void
  uiSettings?: Partial<Schema<'UISettingsResponse'>>
  /** Library counts: whether the armory holds anything decides its entry, and
   *  All stats in the drawer opens every one. */
  stats?: Schema<'StatsResponse'> | null
}

export default function MobileSidebar({
  user,
  onLogout,
  uiSettings = {},
  stats = null,
}: MobileSidebarProps) {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = useState(false)
  const showDrawer = useExitPresence(moreOpen)
  const [statsOpen, setStatsOpen] = useState(false)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const location = useLocation()

  // Escape closes the drawer and hands focus back to the button that opened it.
  useEffect(() => {
    if (!moreOpen) return undefined
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMoreOpen(false)
      moreButtonRef.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [moreOpen])
  const isGuest = user?.role === 'guest'
  const routes = visibleSections(uiSettings, user, stats?.armory_books)
  const bar: NavRoute[] = uiSettings.sidebar_order?.length
    ? routes.slice(0, 4)
    : routes.filter((id) =>
        [
          routes.includes('library') ? 'library' : 'armory',
          'search',
          'favorites',
          'campaigns',
        ].includes(id)
      )
  const drawer = routes.filter((id) => !bar.includes(id))
  const moreRoutes = ['/settings', ...drawer.map((id) => '/' + id)]
  const barLink = (id: NavRoute) => {
    const Icon = icons[id]
    return (
      <NavLink
        key={id}
        to={'/' + id}
        end={id !== 'library' && id !== 'armory' && id !== 'leagues' && id !== 'armies'}
        style={({ isActive }) => mobileNavStyle(isActive)}
      >
        <Icon size={20} />
        {customLabels[id] ?? t(`nav.${id}`)}
      </NavLink>
    )
  }
  const moreActive =
    location.pathname === '/table-settings' ||
    moreRoutes.some((r) => location.pathname.startsWith(r))

  if (isGuest) {
    // Guests only have their own side of the app - a campaign's guest their
    // campaign(s) and characters, a league's their league(s) and armies - so a
    // minimal bar holds it all.
    const links = routes.map((id) => ({
      to: '/' + id,
      Icon: icons[id],
      label: customLabels[id] ?? t(`nav.${id}`),
    }))
    return (
      <nav
        aria-label={t('a11y.mainNavigation')}
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 100,
          background: 'var(--bg-panel)',
          borderTop: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'space-around',
          padding: '8px 0 max(8px, env(safe-area-inset-bottom))',
        }}
      >
        {links.map(({ to, Icon, label }) => (
          <NavLink key={to} to={to} end={false} style={({ isActive }) => mobileNavStyle(isActive)}>
            <Icon size={20} />
            {label}
          </NavLink>
        ))}
        <button onClick={onLogout} style={mobileNavStyle(false)}>
          <LuLogOut size={20} />
          {t('nav.logOut')}
        </button>
      </nav>
    )
  }

  return (
    <>
      {/* Bottom bar */}
      <nav
        aria-label={t('a11y.mainNavigation')}
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 100,
          background: 'var(--bg-panel)',
          borderTop: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'space-around',
          padding: '8px 0 max(8px, env(safe-area-inset-bottom))',
        }}
      >
        {bar.map(barLink)}
        <button
          ref={moreButtonRef}
          onClick={() => setMoreOpen((o) => !o)}
          aria-expanded={moreOpen}
          aria-controls={moreOpen ? 'mobile-more-menu' : undefined}
          style={mobileNavStyle(moreActive || moreOpen)}
        >
          {moreOpen ? <LuX size={20} /> : <LuEllipsis size={20} />}
          {t('nav.more')}
        </button>
      </nav>
      {/* More drawer. After the bar in the DOM (it is fixed, so this does not
          move it): swiping on from the More button reaches its items next. */}
      {showDrawer && (
        <>
          <div
            className="mobile-more-scrim"
            inert={!moreOpen}
            onClick={() => setMoreOpen(false)}
            aria-hidden="true"
            style={{ position: 'fixed', inset: 0, zIndex: 110 }}
          />
          <nav
            id="mobile-more-menu"
            className="mobile-more-drawer"
            inert={!moreOpen}
            aria-label={t('a11y.moreNavigation')}
            style={{
              position: 'fixed',
              bottom: 'calc(64px + env(safe-area-inset-bottom, 0px))',
              maxHeight: 'calc(100dvh - 64px - env(safe-area-inset-bottom, 0px))',
              overflowY: 'auto',
              left: 0,
              right: 0,
              zIndex: 120,
              background: 'var(--bg-panel)',
              borderTop: '1px solid var(--border)',
              padding: '8px 0',
            }}
          >
            {sidebarGroups(drawer).map(({ kind, ids }) => {
              const links = ids.map((id) => {
                return (
                  <MoreItem
                    key={id}
                    to={'/' + id}
                    Icon={icons[id]}
                    label={customLabels[id] ?? t(`nav.${id}`)}
                    onClick={() => setMoreOpen(false)}
                  />
                )
              })
              if (kind === 'content' || kind === 'discovery')
                return <Fragment key={ids[0]}>{links}</Fragment>
              const badge = kind === 'wargaming' ? t('nav.beta') : undefined
              const label = kind === 'table' ? '跑团' : t(`nav.${kind}`)
              return (
                <div
                  key={ids[0]}
                  role="group"
                  aria-label={badge ? label + ' (' + badge + ')' : label}
                  style={drawerGroupStyle}
                >
                  <NavGroupHeader label={label} badge={badge} inset={24} />
                  {links}
                </div>
              )
            })}
            <MoreItem
              to="/settings"
              Icon={LuSettings}
              label={t('nav.settings')}
              onClick={() => setMoreOpen(false)}
            />
            {/* The phone has no stats footer, so every stat is one tap away here. */}
            {stats && (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false)
                  setStatsOpen(true)
                }}
                style={{
                  ...moreItemStyle,
                  width: '100%',
                  border: 'none',
                  background: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-dim)',
                }}
              >
                <LuChartColumn size={18} />
                <span>{t('stats.showAll')}</span>
              </button>
            )}
            <button
              onClick={() => {
                setMoreOpen(false)
                onLogout!()
              }}
              style={{
                ...moreItemStyle,
                width: '100%',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-dim)',
              }}
            >
              <LuLogOut size={18} />
              <span>{t('nav.logOut')}</span>
            </button>
          </nav>
        </>
      )}
      {statsOpen && stats && <StatsModal stats={stats} onClose={() => setStatsOpen(false)} />}
    </>
  )
}

// A titled group in the drawer, set off from the rows above it by a rule.
const drawerGroupStyle: CSSProperties = {
  borderTop: '1px solid var(--border)',
  marginTop: 4,
  paddingTop: 10,
}

const mobileNavStyle = (active: boolean): CSSProperties => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 2,
  background: 'none',
  border: 'none',
  textDecoration: 'none',
  color: active ? 'var(--gold)' : 'var(--text-muted)',
  fontSize: 13,
  padding: '4px 3px',
  minWidth: 44,
  textAlign: 'center',
  overflowWrap: 'anywhere',
  textWrap: 'balance',
  cursor: 'pointer',
})
