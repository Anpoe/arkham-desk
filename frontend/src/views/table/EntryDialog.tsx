import useIsMobile from '../../hooks/useIsMobile'
import './scenePlans.css'
import { PlanProvider, EntryResources, useAttachedEntries } from './SceneResources'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Entry, Module } from './store'
import EntrySheet from './EntrySheet'
import PrepDialog from './PrepDialog'

// The notebook can return to its map or memo. During play the same cards
// have campaign actions in place of the notebook's source editor.
export default function EntryDialog(props: Parameters<typeof CardTrail>[0]) {
  const attached = useAttachedEntries()
  if (attached) return <CardTrail {...props} />
  return (
    <PlanProvider key={props.m.id} m={props.m}>
      <CardTrail {...props} />
    </PlanProvider>
  )
}

function CardTrail({
  m,
  cards,
  inspect,
  remove,
  close,
  edit,
  actions,
  title,
  width,
  children,
}: {
  m: Module
  cards: Entry[]
  inspect: (entry: Entry) => void
  remove: (entry: Entry) => void
  close: () => void
  edit?: (entry: Entry) => void
  actions?: (entry: Entry, dismiss: () => void) => ReactNode
  title?: string
  width?: number
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const ids = JSON.stringify(cards.map((e) => e.id))
  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    if (el.closest('[role=dialog]')?.contains(document.activeElement))
      el.focus({ preventScroll: true })
    el.lastElementChild?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [ids])
  const mobile = useIsMobile(840)
  const attached = useAttachedEntries()
  const [choice, choose] = useState<{ ids: string; id: string }>()
  const latest = cards[cards.length - 1]
  const active = choice?.ids === ids ? cards.find((e) => e.id === choice.id) : latest
  const side = !mobile && active && attached?.has(active.id) ? active : undefined
  const [leaving, setLeaving] = useState<Entry>()
  const shown = side ?? (!mobile ? leaving : undefined)
  useLayoutEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => setLeaving(undefined), 160)
    return () => window.clearTimeout(timer)
  }, [leaving])
  function toggleSide(e: Entry) {
    const hiding = side?.id === e.id
    setLeaving(
      hiding && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? e : undefined
    )
    choose({ ids, id: hiding ? '' : e.id })
  }
  const baseWidth = Math.min(1280, 560 * cards.length)
  const related = t('desk.related')
  if (!cards.length && !title) return null
  return (
    <PrepDialog
      title={cards.length ? related : (title ?? '')}
      width={cards.length ? baseWidth : width}
      companion={
        attached ? (
          !mobile && cards.some((e) => attached.has(e.id)) ? (
            <aside
              className="prep entry-companion"
              inert={!side}
              hidden={!shown}
              aria-label={shown ? shown.name + '的素材' : undefined}
            >
              {shown && <EntryResources key={shown.id} entry={shown} scattered />}
            </aside>
          ) : null
        ) : undefined
      }
      initialFocusRef={panel}
      close={close}
    >
      {(dismiss) => (
        <>
          {children}
          {cards.length > 0 && (
            <div className="note-trail" tabIndex={-1} ref={panel} aria-label={related}>
              {cards.map((e) => (
                <EntrySheet
                  key={e.id}
                  e={e}
                  mobile={mobile}
                  showing={side?.id === e.id}
                  toggle={() => toggleSide(e)}
                  m={m}
                  entries={m.entries}
                  inspect={inspect}
                  close={() => (cards.length === 1 ? dismiss() : remove(e))}
                  edit={edit}
                  actions={actions?.(e, dismiss)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </PrepDialog>
  )
}
