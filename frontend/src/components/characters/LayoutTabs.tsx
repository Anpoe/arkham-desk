import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { tabBtn } from './characterStyles'

/**
 * The pages of a sheet - `<g-tabs>` in a layout, one `<g-tab>` per page.
 *
 * A printed character sheet is several pages, and putting all of them on one
 * scrolling screen buried the second page's contents under the first's. Only
 * the chosen page is drawn, so a page's fields cost nothing until it is opened.
 * A page with a local editing draft can stay mounted while hidden.
 *
 * `tabs` is `[{ title, content }]`, already filtered for any `visible_if`, so a
 * Spells page can disappear for a character who casts nothing.
 */
export interface LayoutTab {
  title: string
  content: ReactNode
  keepMounted?: boolean
  after?: readonly string[]
}

export interface LayoutTabsProps {
  tabs: LayoutTab[]
  scope: string
}

export default function LayoutTabs({ tabs, scope }: LayoutTabsProps) {
  const [active, setActive] = useState(0)
  const current = Math.min(active, tabs.length - 1)
  const selected = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const tab = selected.current
    const strip = tab?.parentElement
    if (!tab || !strip) return
    const reveal = () => {
      if (strip.scrollWidth <= strip.clientWidth) return
      const bounds = strip.getBoundingClientRect()
      const item = tab.getBoundingClientRect()
      if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left
      else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right
    }
    reveal()
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [current, tabs.length])

  if (!tabs.length) return null

  return (
    <div className="gc-tabs">
      <div
        role="tablist"
        className="gc-tablist"
        style={{
          display: 'flex',
          gap: 4,
          borderBottom: '1px solid var(--border)',
          marginBottom: 12,
        }}
      >
        {tabs.map((tab, index) => (
          <button
            key={`${scope}-tab-${index}`}
            type="button"
            role="tab"
            ref={index === current ? selected : undefined}
            id={`${scope}-tab-${index}`}
            aria-selected={index === current}
            aria-controls={`${scope}-panel-${index}`}
            onClick={() => setActive(index)}
            style={tabBtn(index === current)}
          >
            {tab.title}
          </button>
        ))}
      </div>
      {tabs.map((tab, index) =>
        index === current || tab.keepMounted ? (
          <div
            key={`${scope}-panel-${index}`}
            role="tabpanel"
            id={`${scope}-panel-${index}`}
            aria-labelledby={`${scope}-tab-${index}`}
            className="gc-tabpanel"
            hidden={index !== current}
            style={index !== current ? { display: 'none' } : undefined}
          >
            {tab.content}
          </div>
        ) : null
      )}
    </div>
  )
}
