import ModulePreview from './ModulePreview'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api, { campaigns, client } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { cancelBtn, inputStyle, submitBtn } from './campaignEditorShared'
import { context, read, type Item } from './HostSources'
import { TargetSummary } from './TargetSummary'

export type Props = {
  cid: string
  actor: string
  campaignName: string
  onLinked: () => void
  primary?: boolean
  disabled?: boolean
}
type Scope = Pick<Props, 'actor' | 'cid' | 'campaignName'>
export type Attempt = { id: string; digest: string; generation: string; title: string }

async function target({ actor, cid, campaignName }: Scope) {
  const [ctx, all, origins] = await Promise.all([context(), campaigns.list(true), read(cid)])
  const list = all.filter((c) => c.owner_id === actor && !c.is_gm_campaign)
  const current = list.find((c) => c.id === cid)
  if (
    ctx.actor !== actor ||
    !ctx.generation ||
    !ctx.writable ||
    !current ||
    current.locked ||
    current.is_archived ||
    current.name !== campaignName
  )
    throw Error()
  return { list, origins, generation: ctx.generation }
}

async function load(scope: Scope) {
  const [data, library] = await Promise.all([
    target(scope),
    client.get('/campaigns/{campaign_id}/hosting/module-index', {
      path: { campaign_id: scope.cid },
    }),
  ])
  if (
    library.actor !== scope.actor ||
    library.campaign_id !== scope.cid ||
    library.generation !== data.generation ||
    !Array.isArray(library.modules)
  )
    throw Error()
  const modules = library.modules
  if (modules.some((m) => !m.id) || new Set(modules.map((m) => m.id)).size !== modules.length)
    throw Error()
  return { ...data, modules, revision: library.revision }
}
const source = (id: string) =>
  api.get(
    '/campaigns/hosting/source?' + new URLSearchParams({ kind: 'module', key: id, page: '1' })
  ) as Promise<Item>
const matches = (item: Item, id: string) =>
  item.kind === 'module' && item.source_id === id && item.page === 1

export default function Picker(
  props: Props & {
    pending?: Attempt
    remember: (value?: Attempt) => void
    close: (title?: string) => void
  }
) {
  const { t } = useTranslation()
  const { cid, actor, campaignName, disabled, pending, remember, close } = props
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>()
  const [id, choose] = useState(pending?.id ?? '')
  const [retry, reload] = useState(0)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const mounted = useRef(false)
  const blocked = useRef(disabled)
  useEffect(() => {
    blocked.current = disabled
  }, [disabled])
  const result = useRef('')
  const status = useRef<HTMLDivElement>(null)
  const select = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    mounted.current = true
    let live = true
    setData(undefined)
    fail('')
    load({ cid, actor, campaignName })
      .then((next) => {
        if (live) setData(next)
      })
      .catch(() => {
        if (live) fail('entryLink.failed')
      })
    return () => {
      live = false
      mounted.current = false
    }
  }, [cid, actor, campaignName, retry])
  useEffect(() => {
    if (error || busy || pending) status.current?.focus()
    else if (data) select.current?.focus()
  }, [data, error, busy, pending])
  const selected = data?.modules.find((m) => m.id === id)
  const linked = data?.origins.some((item) => matches(item, id))
  const empty = selected && !selected.places && !selected.scenes && !selected.people
  const title = selected?.title?.trim() || t('entryLink.untitled')
  const allowed = !!selected && !linked && !empty && !error && !disabled
  async function confirm() {
    if (running.current || !data || disabled || (!pending && !allowed)) return
    running.current = true
    setBusy(true)
    fail('')
    let attempt = pending
    try {
      if (!attempt) {
        const item = await source(id)
        const fresh = await load({ cid, actor, campaignName })
        if (!mounted.current || blocked.current) return
        if (
          !matches(item, id) ||
          !item.digest ||
          item.linked_pages?.[cid] ||
          item.changed_for?.includes(cid) ||
          fresh.origins.some((x) => matches(x, id)) ||
          fresh.revision !== data.revision ||
          fresh.generation !== data.generation ||
          !fresh.modules.some((m) => m.id === id && m.title === selected?.title)
        ) {
          fail('entryLink.changed')
          return
        }
        attempt = { id, digest: item.digest, generation: fresh.generation, title }
        const body = {
          kind: 'module',
          source_id: id,
          digest: item.digest,
          actor,
          generation: fresh.generation,
          request_id: crypto.randomUUID(),
          page: 1,
          expected_page: 0,
        }
        remember(attempt)
        try {
          await api.post('/campaigns/' + encodeURIComponent(cid) + '/hosting/origins', body)
        } catch (e) {
          if (
            [400, 401, 403, 404, 409, 410, 422].includes((e as { status?: number }).status ?? 0)
          ) {
            remember(undefined)
            fail('entryLink.changed')
            return
          }
        }
      }
      const [fresh, item] = await Promise.all([
        target({ cid, actor, campaignName }),
        source(attempt.id),
      ])
      if (!mounted.current || blocked.current) return
      const origin = fresh.origins.find((x) => matches(x, id))
      if (
        fresh.generation !== attempt.generation ||
        !matches(item, id) ||
        item.linked_pages?.[cid] !== 1 ||
        item.digest !== attempt.digest ||
        origin?.digest !== attempt.digest ||
        origin.revised
      )
        throw Error()
      result.current = attempt.title
    } catch {
      if (mounted.current) fail(attempt ? 'entryLink.unknown' : 'entryLink.failed')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const exit = useRef<() => void>(undefined)
  useEffect(() => {
    if (!busy && result.current) exit.current?.()
  }, [busy])
  return (
    <CharacterDialog
      title={t('entryLink.open')}
      maxWidth={510}
      onClose={busy ? undefined : () => close(result.current)}
    >
      {(dismiss) => {
        exit.current = dismiss
        return (
          <div className="target-picker module-link" aria-busy={busy}>
            <div>
              <div style={{ fontSize: 13, color: 'var(--text-dim)' }}>{t('entryLink.target')}</div>
              {data &&
              data.list.some((c) => c.id !== cid && c.name.trim() === campaignName.trim()) ? (
                <TargetSummary list={data.list} id={cid} busy={busy} hideCheck />
              ) : (
                <strong>{campaignName}</strong>
              )}
            </div>
            {data && data.modules.length > 0 && !pending && (
              <label>
                {t('entryLink.module')}
                <select
                  ref={select}
                  value={id}
                  style={{ ...inputStyle, minHeight: 44 }}
                  disabled={busy}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">{t('entryLink.choose')}</option>
                  {data.modules.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.title?.trim() || t('entryLink.untitled')}
                      {data.modules.some(
                        (x) => x.id !== m.id && x.title?.trim() === m.title?.trim()
                      ) &&
                        ' · #' +
                          (data.modules.some(
                            (x) => x.id !== m.id && x.id.slice(0, 8) === m.id.slice(0, 8)
                          )
                            ? m.id
                            : m.id.slice(0, 8))}
                      {data.origins.some((x) => matches(x, m.id))
                        ? ' · ' + t('entryLink.linked')
                        : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(selected || pending) && (
              <div>
                {!!pending && <strong>{pending.title || title}</strong>}
                <ModulePreview
                  campaign={cid}
                  moduleId={id}
                  title={title}
                  counts={pending ? undefined : selected}
                />
              </div>
            )}
            <div ref={status} tabIndex={-1}>
              {error ? (
                <div role="alert">{t(error)}</div>
              ) : (
                <div role="status">
                  {busy
                    ? t('entryLink.saving')
                    : !data
                      ? t('entryLink.loading')
                      : pending
                        ? t('entryLink.unknown')
                        : !data.modules.length
                          ? t('entryLink.empty')
                          : linked
                            ? t('entryLink.linked')
                            : empty
                              ? t('entryLink.noEntries')
                              : t('entryLink.effect')}
                </div>
              )}
            </div>
            {data && !pending && (!data.modules.length || empty) && (
              <Link to="/prep">{t('entryLink.prep')}</Link>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <button type="button" style={cancelBtn} disabled={busy} onClick={dismiss}>
                {t(linked || pending ? 'entryLink.close' : 'entryLink.cancel')}
              </button>
              {error && (!pending || !data) ? (
                <button
                  type="button"
                  style={submitBtn}
                  disabled={busy}
                  onClick={() => {
                    choose(pending?.id ?? '')
                    reload((n) => n + 1)
                  }}
                >
                  {t('entryLink.reload')}
                </button>
              ) : data && (pending || (!linked && data.modules.length > 0 && !empty)) ? (
                <button
                  type="button"
                  style={submitBtn}
                  disabled={busy || disabled || (!pending && !allowed)}
                  onClick={() => void confirm()}
                >
                  {t(pending ? 'entryLink.check' : 'entryLink.confirm')}
                </button>
              ) : null}
            </div>
          </div>
        )
      }}
    </CharacterDialog>
  )
}
