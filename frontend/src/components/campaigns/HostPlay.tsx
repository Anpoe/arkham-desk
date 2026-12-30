import { readChanges } from './fieldState'
import CampaignAbout from './CampaignAbout'
import CampaignStage from './CampaignStage'
import type { Cover } from './StageArt'
import { names } from './PreparationNames'
import Preparation from './Preparation'
import { MissingBooks } from './HostMissing'
import { Returns } from './HostReturns'
import RecordEditor from './HostRecordEditor'
import type { PartyControls } from './crew'
import { useImperativeHandle, useEffect, useState, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { LuArrowLeft, LuPlay, LuBookOpen, LuCheck } from 'react-icons/lu'
import type { Schema } from '../../api'
import { getView, writeAction, reconcile } from './HostActions'
import { cancelBtn, submitBtn } from './campaignEditorShared'
import './hostPlay.css'

type View = Schema<'PlayView'>
type Command = Schema<'PlayAction'>
type Dispatch = (values: Partial<Command> & { action: Command['action'] }) => Promise<boolean>
export default function HostPlay({
  cid,
  actor,
  locked,
  openPlay,
  partyControls,
  managed,
  name,
  description,
  cover,
  personal,
  onConverted,
  group,
}: {
  name: string
  description?: string
  cover?: Cover
  personal: boolean
  onConverted: () => void
  managed: (value: boolean) => void
  group: boolean
  cid: string
  actor: string
  locked: boolean
  partyControls?: RefObject<PartyControls | null>
  openPlay: RefObject<{ open_session: string; play_revision: number } | undefined>
}) {
  const { t } = useTranslation()
  const [data, setData] = useState<View | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shortcut, goTo] = useState<import('./PreparationWorkspace').PrepTarget>()
  const [selected, select] = useState<string | null>(null)
  const play = useRef<HTMLElement>(null)
  const previous = useRef<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [leaving, setLeaving] = useState(false)
  const [success, setSuccess] = useState(false)
  useEffect(() => {
    if (!success) return
    const timer = window.setTimeout(() => setSuccess(false), 2400)
    return () => window.clearTimeout(timer)
  }, [success])
  const [check, setCheck] = useState<ReturnType<typeof reconcile>>({
    pending: undefined,
    changed: false,
  })
  const [localChange, setLocalChange] = useState<{ from: number; to: number }>()
  const [serial, bump] = useState(0)
  useEffect(() => {
    if (selected) panel.current?.focus({ preventScroll: true })
    else if (previous.current) {
      const buttons = play.current?.querySelectorAll<HTMLButtonElement>('[data-session]')
      const source = Array.from(buttons ?? []).find((el) => el.dataset.session === previous.current)
      const fallback = play.current?.querySelector<HTMLButtonElement>('[data-start]')
      const target = source ?? fallback
      target?.focus()
    }
    previous.current = selected
    setLeaving(false)
  }, [selected])
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => {
      setLeaving(false)
      select(null)
    }, 160)
    return () => window.clearTimeout(timer)
  }, [leaving])
  const receive = (v: View) => {
    const result = reconcile(v)
    setCheck(result)
    if (result.changed) bump((n) => n + 1)
    setData(v)
    if (v.converted && !group) onConverted()
  }
  useEffect(() => {
    managed(!!data?.managed)
    const last = data?.sessions.at(-1)
    openPlay.current =
      last && !last.ended && data
        ? { open_session: last.id, play_revision: data.revision }
        : undefined
    return () => {
      openPlay.current = undefined
    }
  }, [data, openPlay, managed])
  const op = useRef(0)
  const saving = useRef(false)
  useEffect(() => {
    const ticket = ++op.current
    let active = true
    void (async () => {
      try {
        const r = await getView(cid)
        if (active && ticket === op.current && r.actor === actor && r.campaign_id === cid) {
          receive(r)
          setError('')
        }
      } catch {
        if (active && ticket === op.current) {
          setData(null)
          setError(group ? '' : 'hosting.failed')
        }
      }
    })()
    return () => {
      active = false
    }
  }, [cid, actor, locked, group]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = async () => {
    const ticket = ++op.current
    try {
      const r = await getView(cid)
      if (ticket !== op.current) return
      if (r.actor !== actor || r.campaign_id !== cid) {
        setData(null)
        return
      }
      receive(r)
      setError('')
      setSuccess(false)
    } catch (e) {
      if (ticket === op.current) {
        if ([401, 403, 404].includes((e as { status?: number }).status ?? 0)) setData(null)
        setError(group && (e as { status?: number }).status === 404 ? '' : 'hosting.failed')
      }
    }
  }
  useEffect(() => {
    const resync = () => {
      if (!document.hidden && !saving.current) void refresh()
    }
    window.addEventListener('focus', resync)
    window.addEventListener('pageshow', resync)
    return () => {
      window.removeEventListener('focus', resync)
      window.removeEventListener('pageshow', resync)
    }
  }, [cid, actor]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (values: Parameters<Dispatch>[0], retry = false, close?: () => void) => {
    if (!data || locked || !data.writable || saving.current) return false
    saving.current = true
    const ticket = ++op.current
    setBusy(true)
    setError('')
    setSuccess(false)
    try {
      const { fresh, receipt, recovered } = await writeAction(
        data,
        values,
        retry ? check.pending : undefined
      )
      if (op.current !== ticket) return false
      if (close && values.action === 'end') {
        close()
        if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
          await new Promise((resolve) => window.setTimeout(resolve, 160))
        if (op.current !== ticket) return false
      }
      setLocalChange(
        values.action === 'change' &&
          !retry &&
          fresh.revision === data.revision + 1 &&
          values.session_id === fresh.sessions.at(-1)?.id &&
          !fresh.sessions.at(-1)?.ended
          ? { from: data.revision, to: fresh.revision }
          : undefined
      )
      receive(fresh)
      if (retry) bump((n) => n + 1)
      if (values.action === 'start' && !recovered) select(receipt.session_id)
      if (values.action === 'end') select(null)
      setSuccess(true)
      return true
    } catch {
      if (op.current === ticket) {
        await refresh()
        setError('hosting.conflict')
      }
      return false
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  useImperativeHandle(partyControls, () => ({
    refresh: () => {
      if (!saving.current) void refresh()
    },
    register: ({ name, hp, ac, memo, id }) =>
      submit({
        action: 'add_member',
        request_id: id.slice('guest:'.length),
        body: JSON.stringify({ name, hp, ac, memo }),
      }),
  }))
  const issue = error && (
    <div role="alert">
      {t(error)}{' '}
      <button style={cancelBtn} disabled={busy} onClick={() => void refresh()}>
        {t('hosting.refresh')}
      </button>
    </div>
  )
  if (!data)
    return (
      <>
        {issue}
        {personal && description && <CampaignAbout description={description} />}
      </>
    )
  const latest = data.sessions.at(-1)
  const current = data.sessions.find((s) => s.id === selected)
  const canWrite = data.writable && !locked
  if (!canWrite && !latest && group && !data.converted) return null
  const solo = personal && !group && !data.converted
  const missing = (
    <>
      {canWrite && !!data.missing_books?.length && (
        <MissingBooks key={cid + data.revision} data={data} refresh={refresh} />
      )}
    </>
  )
  const primary = (
    <>
      {!canWrite ? (
        <span>{t(data.converted ? 'hosting.readonly' : 'hosting.read')}</span>
      ) : (
        !current && (
          <button
            style={
              solo && !latest && !data.sources.length && !data.objects.length
                ? cancelBtn
                : submitBtn
            }
            title={
              solo ? t(latest && !latest.ended ? 'stage.resumeTip' : 'stage.startTip') : undefined
            }
            data-start=""
            disabled={!!data.missing_books?.length || busy || !!check.pending}
            onClick={() => {
              if (latest && !latest.ended) select(latest.id)
              else void submit({ action: 'start' })
            }}
          >
            <LuPlay size={15} />
            {latest && !latest.ended
              ? t(solo ? 'stage.resume' : 'hosting.resume', { n: latest.number })
              : t('hosting.start', { n: (latest?.number || 0) + 1 })}
          </button>
        )
      )}
    </>
  )
  const prepare = (
    <>
      {(!group || data.converted) && (
        <Preparation
          key={data.generation}
          host={data}
          shortcut={shortcut}
          clearShortcut={() => goTo(undefined)}
          onSaved={(from, to) =>
            setLocalChange((prev) => ({ from: prev?.to === from ? prev.from : from, to }))
          }
          locked={!canWrite || busy || !!check.pending}
          refresh={refresh}
        />
      )}
    </>
  )
  const status = (
    <>
      <span role="status">{busy ? t('hosting.running') : success ? t('hosting.saved') : ''}</span>
    </>
  )
  const returns = (
    <>{!group && <Returns menu={solo} key={actor + cid} cid={cid} version={data.revision} />}</>
  )
  const warnings = (
    <>
      {issue}
      {canWrite && check.broken && <div role="alert">{t('hosting.localError')}</div>}
      {canWrite && check.pending && (
        <div className="hosting-actions" role="alert">
          {t('hosting.recheck')}{' '}
          {check.pending.body.session_id &&
            t('hosting.review', {
              n: data.sessions.find((s) => s.id === check.pending?.body.session_id)?.number,
            })}{' '}
          · {check.pending.body.request_id.slice(0, 8)}
          <button style={cancelBtn} disabled={busy} onClick={() => void refresh()}>
            {t('hosting.refresh')}
          </button>
          <button
            style={cancelBtn}
            disabled={busy}
            onClick={() => {
              if (check.pending) void submit(check.pending.body, true)
            }}
          >
            {t('hosting.retry')}
          </button>
        </div>
      )}
      {check.changed && !error && !check.pending && (
        <div role="status">{t('hosting.resolved')}</div>
      )}
    </>
  )
  const history = (
    <>
      {data.sessions
        .filter((s) => s.ended)
        .slice()
        .reverse()
        .map((s) => (
          <button
            style={cancelBtn}
            key={s.id}
            data-session={s.id}
            disabled={busy || leaving}
            aria-pressed={selected === s.id}
            onClick={() => select(s.id)}
          >
            <LuBookOpen size={15} />
            {t('hosting.review', { n: s.number })}
          </button>
        ))}
    </>
  )
  const back = (
    <>
      {current && (
        <button
          className="stage-leave"
          style={cancelBtn}
          disabled={busy || leaving}
          onClick={() => {
            if (window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches)
              setLeaving(true)
            else select(null)
          }}
        >
          <LuArrowLeft size={16} aria-hidden="true" />
          {t('hosting.leave')}
        </button>
      )}
    </>
  )
  const { cancelled } = readChanges(data.records)
  const record = (
    <>
      {current && (
        <div
          ref={panel}
          tabIndex={-1}
          inert={leaving}
          aria-label={t(current.ended ? 'hosting.review' : 'hosting.active', { n: current.number })}
          role="region"
          className={'hosting-fields hosting-session' + (leaving ? ' is-closing' : '')}
          key={data.generation + ':' + current.id + ':' + serial}
        >
          {(!solo || current.ended) && (
            <strong>
              {t(current.ended ? 'hosting.review' : 'hosting.active', { n: current.number })} ·{' '}
              {new Date(current.started!).toLocaleDateString()}
            </strong>
          )}
          {current.ended && current.place && (
            <div>
              {t('prepare.party')} · {names(data.objects)(current.place)}
            </div>
          )}
          {current.summary && (
            <div>
              {t('hosting.summary')} · {current.summary}
            </div>
          )}
          {current.plan && (
            <div>
              {t('hosting.plan')} · {current.plan}
            </div>
          )}
          {current.ended &&
            !current.summary &&
            !current.plan &&
            !data.records.some((n) => n.session_id === current.id) && (
              <span>{t('hosting.blank')}</span>
            )}
          <div className="host-notes">
            {data.records
              .filter(
                (n) =>
                  n.session_id === current.id ||
                  (!current.ended && n.kind === 'task' && !n.completed_in)
              )
              .map((n) => (
                <div className="hosting-actions" key={n.id}>
                  {n.change ? (
                    <div className="desk-record">
                      <small>
                        {cancelled.has(n.id)
                          ? t('desk.undone')
                          : n.change.undo
                            ? t('desk.correction')
                            : t('desk.kind.' + n.change.category)}{' '}
                        · {n.change.scene_name}
                      </small>
                      <div>
                        <strong>{n.change.name}</strong>
                        {' · '}
                        {cancelled.has(n.id) ? <s>{n.change.result}</s> : n.change.result}
                      </div>
                      {n.change.detail && (
                        <details className="stage-fold">
                          <summary>{t('desk.details')}</summary>
                          <p>{n.change.detail}</p>
                        </details>
                      )}
                    </div>
                  ) : (
                    <span>
                      {n.kind === 'task'
                        ? t('hosting.todo')
                        : n.kind === 'append'
                          ? t('hosting.late', { n: current.number })
                          : t('hosting.note')}{' '}
                      · {n.body}
                    </span>
                  )}
                  {n.completed_in ? (
                    <LuCheck />
                  ) : (
                    n.kind === 'task' &&
                    canWrite &&
                    !current.ended && (
                      <button
                        disabled={busy}
                        style={cancelBtn}
                        onClick={() =>
                          void submit({
                            action: 'complete',
                            record_id: n.id,
                            session_id: current.id,
                          })
                        }
                      >
                        {t('hosting.done')}
                      </button>
                    )
                  )}
                </div>
              ))}
          </div>
          {canWrite && (
            <RecordEditor
              campaignName={name}
              data={data}
              item={current}
              localChange={localChange}
              submit={(values, close) => submit(values, false, close)}
              busy={busy || !!check.pending}
            />
          )}
        </div>
      )}
    </>
  )
  if (solo)
    return (
      <section ref={play} className="hosting-fields stage-shell">
        <CampaignStage
          key={data.generation}
          data={data}
          name={name}
          description={description}
          cover={cover}
          save={
            canWrite && current && !current.ended
              ? (change) =>
                  submit({ action: 'change', session_id: current.id, body: JSON.stringify(change) })
              : undefined
          }
          canWrite={canWrite}
          disabled={busy || !!check.pending || leaving}
          refresh={refresh}
          live={!!current && !current.ended}
          play={current ? back : primary}
          prepare={prepare}
          goTo={goTo}
          log={record}
          back={back}
          tools={
            <>
              {missing}
              {warnings}
              <div className="stage-state">{status}</div>
            </>
          }
          returns={returns}
          history={data.sessions.some((s) => s.ended) ? history : null}
        />
      </section>
    )
  return (
    <section ref={play} className="hosting-fields hosting-play">
      <div className="host-progress">
        {latest && (
          <strong>
            {t(latest.ended ? 'hosting.ended' : 'hosting.active', { n: latest.number })}
          </strong>
        )}
        <div>
          <span>{t('prepare.party')}</span>
          {names(data.objects)(data.place) || t('hosting.place')}
        </div>
        {data.focus && (
          <div>
            <span>{t('prepare.focus')}</span>
            {names(data.objects)(data.focus)}
          </div>
        )}
      </div>
      <div className="hosting-actions">
        {missing}
        {primary}
        {prepare}
        {status}
      </div>
      {returns}
      {warnings}
      <div className="hosting-actions">
        {history}
        {back}
      </div>
      {record}
    </section>
  )
}
