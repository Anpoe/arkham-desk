import { useEffect, useRef, useLayoutEffect } from 'react'

export function moveItem<T extends { id: string }>(items: T[], from: string, to: string) {
  const next = items.slice()
  const start = next.findIndex((x) => x.id === from),
    end = next.findIndex((x) => x.id === to)
  if (start >= 0 && end >= 0) next.splice(end, 0, ...next.splice(start, 1))
  return next
}

export function useJournalSort(
  disabled: boolean,
  move: (group: string | null, from: string, to: string) => void
) {
  const ref = useRef<HTMLDivElement>(null)
  const commit = useRef(move)
  useLayoutEffect(() => {
    commit.current = move
  })
  useEffect(() => {
    const list = ref.current
    if (!list || disabled) return
    const lifetime = new AbortController()
    const options = { signal: lifetime.signal }
    let cancel = () => {}
    let blockUntil = 0
    function start(event: MouseEvent | TouchEvent) {
      cancel()
      blockUntil = 0
      const mouse = 'button' in event
      if (mouse ? event.button !== 0 : event.touches.length !== 1) return
      const el = event.target as HTMLElement
      const handle = el.closest('[data-journal-handle]')
      if (!handle && el.closest('button,input,textarea,select,a,dialog,form,[contenteditable]'))
        return
      const entry = el.closest<HTMLElement>('[data-entry]')
      if (entry && !handle) return
      const candidate = entry ?? el.closest<HTMLElement>('[data-group] > summary')?.parentElement
      if (!candidate) return
      const source = candidate
      const group = entry ? source.closest<HTMLElement>('[data-group]')!.dataset.group! : null
      const selector = entry ? '[data-entry]' : '[data-group]'
      const key = entry ? 'entry' : 'group'
      const rows = Array.from(
        source.parentElement!.querySelectorAll<HTMLElement>(':scope > ' + selector)
      )
      if (rows.length < 2) return
      const origin = mouse ? event : event.touches[0]
      const gesture = new AbortController()
      const opts = { signal: gesture.signal }
      let active = false,
        target = source,
        frame = 0,
        y = origin.clientY
      function lift() {
        active = true
        source.classList.add('journal-lift')
        window.getSelection()?.removeAllRanges()
      }
      const timer = handle ? undefined : setTimeout(lift, 400)
      function finish(save = false) {
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        gesture.abort()
        source.classList.remove('journal-lift')
        target.classList.remove('journal-before', 'journal-after')
        if (active && !handle) blockUntil = Date.now() + 450
        cancel = () => {}
        if (save && active && source !== target && target.isConnected && source.isConnected)
          commit.current(group, source.dataset[key]!, target.dataset[key]!)
      }
      cancel = () => finish()
      function position() {
        const next =
          rows.find((row) => row.getBoundingClientRect().bottom >= y) ?? rows[rows.length - 1]
        if (next === target) return
        target.classList.remove('journal-before', 'journal-after')
        target = next
        if (target !== source)
          target.classList.add(
            rows.indexOf(target) < rows.indexOf(source) ? 'journal-before' : 'journal-after'
          )
      }
      let scroll: HTMLElement | null = source.parentElement
      while (
        scroll &&
        (!/(auto|scroll)/.test(getComputedStyle(scroll).overflowY) ||
          scroll.scrollHeight <= scroll.clientHeight)
      )
        scroll = scroll.parentElement
      const viewport = scroll ?? document.scrollingElement
      function pan() {
        frame = 0
        const rect = scroll?.getBoundingClientRect()
        const speed =
          y < Math.max(0, rect?.top ?? 0) + 44
            ? -9
            : y > Math.min(innerHeight, rect?.bottom ?? innerHeight) - 44
              ? 9
              : 0
        if (speed && viewport) {
          const old = viewport.scrollTop
          viewport.scrollTop += speed
          if (old !== viewport.scrollTop) {
            position()
            frame = requestAnimationFrame(pan)
          }
        }
      }
      function track(e: MouseEvent | TouchEvent) {
        const point = 'touches' in e ? e.touches[0] : e
        if (!active) {
          if (Math.hypot(point.clientX - origin.clientX, point.clientY - origin.clientY) < 5) return
          if (!handle) return finish()
          lift()
        }
        if (e.cancelable) e.preventDefault()
        y = point.clientY
        position()
        if (!frame) frame = requestAnimationFrame(pan)
      }
      if (mouse) {
        window.addEventListener('mousemove', track, opts)
        window.addEventListener('mouseup', () => finish(true), opts)
      } else {
        window.addEventListener('touchmove', track, { ...opts, passive: false })
        window.addEventListener('touchend', () => finish(true), opts)
        window.addEventListener('touchcancel', cancel, opts)
      }
      window.addEventListener('blur', cancel, opts)
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Escape') finish()
        },
        opts
      )
      source.addEventListener(
        'contextmenu',
        (e) => {
          if (active || !mouse) e.preventDefault()
        },
        opts
      )
      source.addEventListener(
        'selectstart',
        (e) => {
          if (active) e.preventDefault()
        },
        opts
      )
    }
    list.addEventListener(
      'mousedown',
      (e) => {
        if (Date.now() >= blockUntil) start(e)
      },
      options
    )
    list.addEventListener('touchstart', start, { ...options, passive: true })
    list.addEventListener(
      'click',
      (e) => {
        if (Date.now() < blockUntil && e.detail) {
          e.preventDefault()
          e.stopPropagation()
        }
      },
      { ...options, capture: true }
    )
    return () => {
      cancel()
      lifetime.abort()
    }
  }, [disabled])
  return ref
}
