import { useEffect, useRef, useState, type RefObject } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { APP_TITLE } from '../hooks/usePageTitle'

/**
 * Tells a screen reader that an in-app navigation happened.
 *
 * A full page load announces the new page by itself; a client-side route change
 * does not, so a blind user who follows a link hears nothing and is left
 * wherever focus happened to be. This does what the browser would have:
 *
 * - Moves focus to `<main>` when the element that had it is gone (the card
 *   that was clicked unmounted with its page) or sits outside `<main>` (a
 *   sidebar link). Focus inside `<main>` that survived the change - a tab in a
 *   tab strip - is left alone, so switching tabs does not throw the user out.
 * - Reads the page title out in a polite live region once the new view sets
 *   one (usePageTitle), if it differs from the one before. The plain app name
 *   is skipped: it would be announced for every page that has not named
 *   itself yet.
 */
export default function RouteAnnouncer({ mainRef }: { mainRef: RefObject<HTMLElement | null> }) {
  const { pathname, key } = useLocation()
  const navigation = useNavigationType()
  const origins = useRef(new Map<string, string>())
  useEffect(() => {
    const main = mainRef.current
    if (!main) return
    const remember = (event: MouseEvent) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element && event.target.closest('a[href]')
      if (!(link instanceof HTMLAnchorElement) || link.target || link.origin !== location.origin)
        return
      const entries = origins.current
      entries.set(key, link.href)
      if (entries.size > 50) entries.delete(entries.keys().next().value!)
    }
    main.addEventListener('click', remember, true)
    return () => main.removeEventListener('click', remember, true)
  }, [key, mainRef])
  const [message, setMessage] = useState('')
  const first = useRef(true)
  // Set by a navigation, consumed by the next title change it causes.
  const pending = useRef(false)
  // The title the user already knows about. A navigation that leaves it as it
  // was (a tab switch within one page) has nothing new to say.
  const shown = useRef(document.title)

  const announce = (title: string) => {
    setMessage(title)
    shown.current = title
    pending.current = false
  }

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const main = mainRef.current
    const active = document.activeElement
    if (main && (!active || active === document.body || !main.contains(active))) {
      main.focus({ preventScroll: true })
    }
    // A view that already set its title on this render (it was cached) has
    // changed it before this effect ran, so read it now; otherwise wait for it.
    if (document.title !== APP_TITLE && document.title !== shown.current) announce(document.title)
    else pending.current = true
  }, [pathname, mainRef])

  useEffect(() => {
    const href = navigation === 'POP' && origins.current.get(key)
    const main = mainRef.current
    if (!href || !main) return
    origins.current.delete(key)
    // Allow a delayed list to populate, without moving the restored scroll
    // position or taking focus back after another interaction.
    const observer = new MutationObserver(restore)
    function restore() {
      const active = document.activeElement
      if (active !== main && active !== document.body) return observer.disconnect()
      const link = Array.from(main!.querySelectorAll<HTMLAnchorElement>('a[href]')).find(
        (a) => a.href === href && a.getClientRects().length
      )
      if (link) {
        observer.disconnect()
        link.focus({ preventScroll: true })
      }
    }
    observer.observe(main, { childList: true, subtree: true })
    restore()
    const stop = () => observer.disconnect()
    const timer = window.setTimeout(stop, 2000)
    window.addEventListener('pointerdown', stop, true)
    window.addEventListener('keydown', stop, true)
    return () => {
      stop()
      clearTimeout(timer)
      window.removeEventListener('pointerdown', stop, true)
      window.removeEventListener('keydown', stop, true)
    }
  }, [navigation, key, mainRef])

  useEffect(() => {
    const titleEl = document.querySelector('title')
    if (!titleEl || typeof MutationObserver === 'undefined') return undefined
    const observer = new MutationObserver(() => {
      const title = document.title
      // The bare app name is never announced, but it does reset what was last
      // said, so coming back to the page before is news again.
      if (title === APP_TITLE) shown.current = title
      else if (pending.current && title !== shown.current) announce(title)
      else if (!pending.current) shown.current = title
    })
    observer.observe(titleEl, { childList: true, characterData: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  )
}
