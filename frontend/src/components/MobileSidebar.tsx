import { sidebarOrder, sidebarGroups, discoveryIndex, type NavRoute } from '../lib/sidebarOrder'
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  LuNotebookPen,
  LuDices,
  LuLibrary,
  LuMap,
  LuImages,
  LuMusic,
  LuBox,
  LuSearch,
  LuSettings,
  LuLogOut,
  LuUser,
  LuHeart,
  LuTags,
  LuEllipsis,
  LuX,
  LuScroll,
  LuUsers,
  LuSwords,
  LuShield,
  LuTrophy,
  LuChartColumn,
} from 'react-icons/lu'
import MoreItem, { moreItemStyle } from './MoreItem'
import StatsModal from './StatsModal'
import NavGroupHeader from './NavGroupHeader'
import type { Schema } from '../api'
import { showArmoryNav } from '../utils/armory'
import { guestScopeOf } from '../lib/guestScope'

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
  const {
    hide_library,
    hide_maps,
    hide_tokens,
    hide_audio,
    hide_models,
    hide_campaigns,
    hide_armies,
    hide_leagues,
  } = uiSettings
  const showArmory = showArmoryNav({
    hidden: uiSettings.hide_armory,
    armoryBooks: stats?.armory_books,
    isAdmin: user?.role === 'admin',
  })
  const order = sidebarOrder(uiSettings.sidebar_order)
  const visible = {
    library: !hide_library,
    armory: showArmory,
    maps: !hide_maps,
    tokens: !hide_tokens,
    audio: !hide_audio,
    models: !hide_models,
    campaigns: !hide_campaigns,
    leagues: !hide_leagues,
    armies: !hide_armies,
  }
  const expand = (items: typeof order): NavRoute[] =>
    items
      .filter((id) => visible[id])
      .flatMap<NavRoute>((id) =>
        id === 'campaigns'
          ? ['campaigns', 'characters']
          : id === 'maps'
            ? ['maps', 'gallery']
            : [id]
      )
  let bar: NavRoute[]
  let drawer: NavRoute[]
  if (uiSettings.sidebar_order?.length) {
    const routes: NavRoute[] = [
      ...expand(order.slice(0, discoveryIndex)),
      'search',
      'tags',
      'favorites',
      ...expand(order.slice(discoveryIndex)),
    ]
    bar = routes.slice(0, 4)
    drawer = routes.slice(4)
  } else {
    // Keep the standard phone shortcuts until a custom order is saved.
    bar = []
    if (visible.library) bar.push('library')
    else if (showArmory) bar.push('armory')
    bar.push('search', 'favorites')
    if (visible.campaigns) bar.push('campaigns')
    drawer = [...expand(order).filter((id) => !bar.includes(id)), 'tags']
  }
  const moreRoutes = ['/settings', ...drawer.map((id) => '/' + id)]
  const icons = {
    characters: LuUsers,
    search: LuSearch,
    tags: LuTags,
    favorites: LuHeart,
    library: LuLibrary,
    armory: LuSwords,
    maps: LuMap,
    gallery: LuImages,
    tokens: LuUser,
    audio: LuMusic,
    models: LuBox,
    campaigns: LuScroll,
    leagues: LuTrophy,
    armies: LuShield,
  }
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
        {t(`nav.${id}`)}
      </NavLink>
    )
  }
  const moreActive = ["/prep", "/play", "/table-settings"].includes(location.pathname) || moreRoutes.some((r) => location.pathname.startsWith(r))

  if (isGuest) {
    // Guests only have their own side of the app - a campaign's guest their
    // campaign(s) and characters, a league's their league(s) and armies - so a
    // minimal bar holds it all.
    const links =
      guestScopeOf(user) === 'wargame'
        ? [
            { to: '/leagues', Icon: LuTrophy, label: t('nav.leagues') },
            { to: '/armies', Icon: LuShield, label: t('nav.armies') },
          ]
        : [
            { to: '/campaigns', Icon: LuScroll, label: t('nav.campaigns') },
            { to: '/characters', Icon: LuUsers, label: t('nav.characters') },
          ]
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
      {moreOpen && (
        <>
          <div
            className="mobile-more-scrim"
            onClick={() => setMoreOpen(false)}
            aria-hidden="true"
            style={{ position: 'fixed', inset: 0, zIndex: 110 }}
          />
          <nav
            id="mobile-more-menu"
            className="mobile-more-drawer"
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
            {user?.role === 'admin' && visible.campaigns && (
              <div role="group" aria-label="跑团" style={drawerGroupStyle}>
                <NavGroupHeader label="跑团" inset={24} />
                <MoreItem to="/prep" Icon={LuNotebookPen} label="备团" onClick={() => setMoreOpen(false)} />
                <MoreItem to="/play" Icon={LuDices} label="AI 带团" onClick={() => setMoreOpen(false)} />
              </div>
            )}
            {sidebarGroups(drawer).map(({ kind, ids }) => {
              const links = ids.map((id) => {
                return (
                  <MoreItem
                    key={id}
                    to={'/' + id}
                    Icon={icons[id]}
                    label={t(`nav.${id}`)}
                    onClick={() => setMoreOpen(false)}
                  />
                )
              })
              if (kind === 'content') return <Fragment key={ids[0]}>{links}</Fragment>
              const badge = kind === 'wargaming' ? t('nav.beta') : undefined
              const label = t(`nav.${kind}`)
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
  padding: '4px 12px',
  cursor: 'pointer',
})
