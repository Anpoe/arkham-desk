import { useState, useRef } from 'react'
import { LuGripVertical } from 'react-icons/lu'
import { settings } from '../../api'
import { sidebarOrder, type Section } from '../../lib/sidebarOrder'
import { useTranslation } from 'react-i18next'
import Spinner from '../Spinner'
import InstantToggle from './InstantToggle'
import SettingsLoadError from './SettingsLoadError'
import { failureMessage, useInstantSettings } from './useInstantSettings'

const ITEMS = [
  { key: 'hide_library', labelKey: 'appSettings.sidebarVisibility.hideLibrary' },
  { key: 'hide_armory', labelKey: 'appSettings.sidebarVisibility.hideArmory' },
  { key: 'hide_maps', labelKey: 'appSettings.sidebarVisibility.hideMaps' },
  { key: 'hide_tokens', labelKey: 'appSettings.sidebarVisibility.hideTokens' },
  { key: 'hide_audio', labelKey: 'appSettings.sidebarVisibility.hideAudio' },
  { key: 'hide_models', labelKey: 'appSettings.sidebarVisibility.hideModels' },
  { key: 'hide_campaigns', labelKey: 'appSettings.sidebarVisibility.hideCampaigns' },
  { key: 'hide_armies', labelKey: 'appSettings.sidebarVisibility.hideArmies' },
  { key: 'hide_leagues', labelKey: 'appSettings.sidebarVisibility.hideLeagues' },
] as const
const KEYS = ITEMS.map(({ key }) => key)

// The sidebar re-reads its settings when told they changed.
const announce = () => window.dispatchEvent(new CustomEvent('grimoire:settings-changed'))

/** Which library sections the sidebar lists, for everyone. */
export default function SidebarVisibilitySection() {
  const { t } = useTranslation()
  const { data, values, loadError, reload, saving, saved, error, toggle } = useInstantSettings(
    KEYS,
    {
      onSaved: announce,
    }
  )

  const [savedOrder, setSavedOrder] = useState<Section[]>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [drag, setDrag] = useState<{ id: Section; to: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const order = savedOrder ?? sidebarOrder(data?.sidebar_order)
  function moved(id: Section, to: number) {
    const next = order.filter((item) => item !== id)
    next.splice(to, 0, id)
    return next
  }
  async function move(id: Section, to: number) {
    if (busy || to < 0 || to >= order.length || order[to] === id) return
    const next = moved(id, to)
    setBusy(true)
    setSavedOrder(next)
    setFailure('')
    try {
      await settings.patch({ sidebar_order: next })
      announce()
      setAnnouncement(t('stats.moved', { position: to + 1, total: order.length }))
    } catch (e) {
      setSavedOrder(order)
      setFailure(failureMessage(e, t))
    } finally {
      setBusy(false)
    }
  }
  const preview = drag ? moved(drag.id, drag.to) : order
  const hint = t('appSettings.sidebarVisibility.reorder')
  return (
    <div>
      <h3
        className="settings-section-title"
        title={t('appSettings.sidebarVisibility.description')}
        aria-description={t('appSettings.sidebarVisibility.description')}
      >
        {t('appSettings.sidebarVisibility.title')}
      </h3>
      {failure && (
        <div role="alert" style={{ color: 'var(--danger)' }}>
          {failure}
        </div>
      )}
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>
      {loadError ? (
        <SettingsLoadError message={loadError} onRetry={reload} />
      ) : !values ? (
        <Spinner size={20} />
      ) : (
        <div
          ref={list}
          onPointerMove={(e) => {
            if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            const rows = Array.from(e.currentTarget.children)
            const target = rows.findIndex((row) => row.getBoundingClientRect().bottom > e.clientY)
            const to = target < 0 ? rows.length - 1 : target
            if (to !== drag.to) setDrag({ ...drag, to })
          }}
          onPointerUp={(e) => {
            if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            setDrag(null)
            void move(drag.id, drag.to)
          }}
          onLostPointerCapture={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
          style={{ maxWidth: 360 }}
        >
          {preview.map((id, index) => {
            const { key, labelKey } = ITEMS.find((item) => item.key === 'hide_' + id)!
            return (
              <div
                key={id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  minHeight: 36,
                  borderRadius: 6,
                  background: drag?.id === id ? 'var(--bg-card-hover)' : undefined,
                }}
              >
                <InstantToggle
                  id={key}
                  label={t(labelKey)}
                  checked={values[key]}
                  onChange={() => void toggle(key)}
                  saving={saving === key}
                  saved={saved === key}
                  error={error?.key === key ? error.message : null}
                />
                <button
                  type="button"
                  aria-label={t('stats.reorder', { name: t(`nav.${id}`) })}
                  aria-description={hint}
                  title={hint}
                  aria-disabled={busy}
                  style={{
                    display: 'grid',
                    placeItems: 'center',
                    width: 34,
                    height: 34,
                    border: 0,
                    background: 'transparent',
                    touchAction: 'none',
                    cursor: busy ? 'wait' : drag ? 'grabbing' : 'grab',
                    color: drag?.id === id ? 'var(--gold)' : 'var(--text-muted)',
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setDrag(null)
                      return
                    }
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                    e.preventDefault()
                    if (!drag) void move(id, index + (e.key === 'ArrowUp' ? -1 : 1))
                  }}
                  onPointerDown={(e) => {
                    if (busy || drag || e.button !== 0) return
                    list.current!.setPointerCapture(e.pointerId)
                    setDrag({ id, to: index })
                  }}
                >
                  <LuGripVertical size={18} />
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
