import ModulePreview from './ModulePreview'
import { LuScroll } from 'react-icons/lu'
import { useTranslation } from 'react-i18next'
import { TargetSummary, optionText, type Choice } from './TargetSummary'
import { useEffect, useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import api, { campaigns, type Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { getView } from './HostActions'
import { createBlank } from './HostCreations'
import { inputStyle, submitBtn, cancelBtn } from './campaignEditorShared'
import { read, context, overview, type Item, type Props } from './HostSources'
export function Picker({
  actor,
  id,
  page,
  kind,
  onClose,
  legacy,
}: Required<Props> & { actor: string; legacy: () => void }) {
  const { t } = useTranslation()
  const [unknown, setUnknown] = useState(false)
  const [detach, setDetach] = useState<number>()
  const [target, choose] = useState('')
  const [name, setName] = useState('')
  const [data, setData] = useState<{
    list: Awaited<ReturnType<typeof campaigns.list>>
    ctx: Schema<'Recent'>
    item: Item
  }>()
  const [retry, reload] = useState(0)
  const [error, fail] = useState('')
  const [saved, done] = useState<{ id: string; list: Choice[]; message: string }>()
  const sourceUrl =
    '/campaigns/hosting/source?' + new URLSearchParams({ kind, key: id, page: String(page) })
  const [created, remember] = useState('')
  const [busy, setBusy] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!body.current) return
    const control = body.current.querySelector<HTMLElement>(
      busy ? '[aria-live]' : saved ? 'a' : error ? '[role=alert]' : 'select:not(:disabled)'
    )
    if (
      saved ||
      busy ||
      error ||
      document.activeElement === document.body ||
      document.activeElement === body.current
    )
      (control || body.current).focus()
  }, [data, error, saved, busy])
  const sending = useRef(false)
  useEffect(() => {
    let live = true
    fail('')
    Promise.all([campaigns.list(true), context(), api.get(sourceUrl)])
      .then(([all, ctx, item]) => {
        if (!live) return
        if (ctx.actor !== actor) throw Error()
        setData({
          list: all.filter((c) => c.owner_id === actor && !c.is_gm_campaign),
          ctx,
          item: item as Item,
        })
      })
      .catch(() => {
        if (live) fail('hosting.pickLoad')
      })
    return () => {
      live = false
    }
  }, [actor, sourceUrl, retry])
  const visibility = data?.item.shares?.[target]
  const shared = !!visibility && visibility !== 'gm'
  const current = data?.list.find((c) => c.id === target)
  const oldPage = data?.item.linked_pages?.[target] || 0
  const changed = data?.item.changed_for?.includes(target)
  const linked = !!oldPage && oldPage === page
  const isModule = kind === 'module'
  const summary = data?.item.summary
  const empty =
    isModule && !linked && !!summary && !summary.places && !summary.scenes && !summary.people
  const duplicate = (c: Choice) =>
    data?.list.some((x) => x.id !== c.id && x.name.trim() === c.name.trim())
  const blocked = shared || !!(changed && !linked) || empty
  const fixed = busy || unknown || !!created
  const commandAllowed =
    !!data?.ctx.writable &&
    !blocked &&
    (target === 'new' ? !!name.trim() : !!current && !current.locked && !current.is_archived)
  async function confirm(checkOnly = false) {
    if (
      !data ||
      sending.current ||
      !commandAllowed ||
      (!checkOnly && unknown) ||
      (linked && detach === undefined)
    )
      return
    sending.current = true
    setBusy(true)
    fail('')
    let cid = created || target
    let sent = checkOnly
    let acknowledged = false
    const { ctx, item } = data
    try {
      if (cid === 'new') {
        const c = await createBlank(
          actor,
          { name: name.trim() },
          'create',
          kind === 'book' ? [{ source_id: id, page, digest: item.digest }] : []
        )
        cid = c.id
        remember(cid)
      }
      if (!checkOnly) {
        const cmd = {
          actor,
          generation: ctx.generation,
          request_id: crypto.randomUUID(),
          kind,
          source_id: id,
          page,
          digest: item.digest,
          detach_revision: detach,
          expected_page: oldPage,
        }
        sent = true
        try {
          await api.post('/campaigns/' + cid + '/hosting/origins', cmd)
          acknowledged = true
        } catch (e) {
          if (
            detach !== undefined &&
            ![400, 401, 403, 404, 409, 410, 422].includes((e as { status?: number }).status || 0)
          )
            throw e
          if (
            [400, 401, 403, 404, 409, 410, 422].includes((e as { status?: number }).status || 0)
          ) {
            sent = false
            throw e
          }
        }
      }
      const [items, all, source] = await Promise.all([
        read(cid),
        campaigns.list(true),
        api.get(sourceUrl),
      ])
      const fresh = source as Item
      const now = await context()
      const list = all.filter((c) => c.owner_id === actor && !c.is_gm_campaign)
      const selected = list.find((c) => c.id === cid)
      if (
        now.actor !== actor ||
        now.generation !== ctx.generation ||
        !now.writable ||
        !selected ||
        selected.locked ||
        selected.is_archived ||
        fresh.digest !== item.digest ||
        fresh.kind !== kind ||
        fresh.source_id !== id
      )
        throw Error()
      const result = items.find((x) => x.kind === kind && x.source_id === id)
      if (
        detach !== undefined
          ? !acknowledged || !!result || !!fresh.linked_pages?.[cid]
          : fresh.linked_pages?.[cid] !== page ||
            (kind === 'book' && fresh.shares?.[cid] !== 'gm') ||
            !result ||
            result.page !== page ||
            result.digest !== item.digest
      )
        throw Error()
      done({
        id: cid,
        list,
        message: !acknowledged
          ? 'hosting.pickFound'
          : detach !== undefined
            ? 'hosting.pickDetached'
            : oldPage
              ? 'hosting.pickMoved'
              : 'hosting.pickAttached',
      })
      setUnknown(false)
    } catch {
      setUnknown(sent)
      fail(
        cid === 'new'
          ? 'hosting.pickCreateUnknown'
          : sent
            ? 'hosting.pickUnknown'
            : 'hosting.pickRejected'
      )
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  async function toggleDetach() {
    if (detach !== undefined) {
      setDetach(undefined)
      return
    }
    setBusy(true)
    try {
      const v = await getView(target)
      if (v.actor !== actor || !v.writable || v.generation !== data?.ctx.generation) throw Error()
      setDetach(v.revision)
    } catch {
      fail('hosting.pickRejected')
    } finally {
      setBusy(false)
    }
  }
  return (
    <CharacterDialog
      title={t(isModule ? 'hosting.pickOpen' : 'hosting.pickTitle')}
      maxWidth={isModule ? 510 : 460}
      onClose={busy ? undefined : onClose}
    >
      {(close) => (
        <div
          className={
            isModule ? 'hosting-fields target-picker module-link' : 'hosting-fields target-picker'
          }
          aria-busy={busy}
          onKeyDownCapture={(e) => {
            if (busy && e.key === 'Tab') e.preventDefault()
          }}
          ref={body}
          tabIndex={-1}
        >
          {error && (
            <div role="alert" tabIndex={-1}>
              {t(error)}{' '}
              {!data && (
                <button style={cancelBtn} onClick={() => reload(retry + 1)}>
                  {t('hosting.pickRetry')}
                </button>
              )}
            </div>
          )}
          {!data && !error && <span role="status">{t('hosting.pickLoading')}</span>}
          {data && (
            <>
              <div>
                {isModule && (
                  <div style={{ fontSize: 13, color: 'var(--text-dim)' }}>
                    {t('entryLink.source')}
                  </div>
                )}
                <strong>
                  {data.item.title}
                  {kind === 'book' ? ' · ' + t('hosting.pickPage', { page }) : ''}
                </strong>
              </div>
              {saved ? (
                <>
                  <div role="status" id="host-target-result">
                    <TargetSummary list={saved.list} id={saved.id} busy={busy} hideCheck />
                    {t(saved.message, { scope: t('hosting.pickOnly') })}
                  </div>
                  <Link
                    style={submitBtn}
                    aria-describedby="host-target-result"
                    to={overview(saved.id)}
                  >
                    {t(isModule ? 'entryLink.enter' : 'hosting.pickView')}
                  </Link>
                </>
              ) : (
                <>
                  {created ? (
                    <strong>{t('hosting.pickCreated', { name })}</strong>
                  ) : (
                    <>
                      <label>
                        {isModule && t('entryLink.target')}
                        <select
                          aria-label={t(isModule ? 'entryLink.target' : 'hosting.pickPersonal')}
                          style={isModule ? { ...inputStyle, minHeight: 44 } : inputStyle}
                          value={target}
                          disabled={fixed || !data.ctx.writable}
                          onChange={(e) => {
                            choose(e.target.value)
                            setDetach(undefined)
                            fail('')
                          }}
                        >
                          <option value="" disabled>
                            {t(
                              !data.ctx.writable
                                ? 'hosting.pickRead'
                                : data.list.length
                                  ? 'hosting.pickChoose'
                                  : 'hosting.pickEmpty'
                            )}
                          </option>
                          {data.list.map((c) => {
                            const recent = data.ctx.creations.find((r) => r.campaign_id === c.id)
                            return (
                              <option key={c.id} value={c.id} disabled={c.locked || c.is_archived}>
                                {[
                                  isModule && !duplicate(c) && Array.from(c.name).length <= 18
                                    ? c.name
                                    : optionText(c, data.list),
                                  data.item.used_by?.includes(c.id) && t('hosting.pickLinked'),
                                  c.is_archived
                                    ? t('hosting.pickArchived')
                                    : c.locked
                                      ? t('hosting.pickRead')
                                      : recent
                                        ? t('hosting.pickSessions', { n: recent.last_number || 0 })
                                        : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </option>
                            )
                          })}
                          <option value="new">{t('hosting.pickNew')}</option>
                        </select>
                      </label>
                      {isModule ? (
                        <>
                          {current &&
                            (duplicate(current) || Array.from(current.name).length > 18) && (
                              <TargetSummary list={data.list} id={target} busy={busy} hideCheck />
                            )}
                          <ModulePreview
                            campaign={current?.id}
                            moduleId={id}
                            title={data.item.title}
                            counts={summary}
                          >
                            {current && !busy && (
                              <a
                                target="_blank"
                                rel="noopener noreferrer"
                                href={overview(current.id)}
                              >
                                {t('hosting.pickCheck')}
                              </a>
                            )}
                          </ModulePreview>
                        </>
                      ) : (
                        <TargetSummary
                          list={data.list}
                          id={target}
                          busy={busy}
                          scope={blocked || linked ? undefined : t('hosting.pickOnly')}
                        />
                      )}
                      {visibility && (
                        <div role="status">
                          {t(shared ? 'hosting.pickShared' : 'hosting.pickExisting')}
                          {shared && !busy && (
                            <Link to={overview(target)}>{t('hosting.pickPrevious')}</Link>
                          )}
                        </div>
                      )}
                      {target === 'new' && (
                        <>
                          <input
                            aria-label={t('hosting.pickName')}
                            placeholder={t('hosting.pickName')}
                            style={isModule ? { ...inputStyle, minHeight: 44 } : inputStyle}
                            value={name}
                            disabled={fixed}
                            onChange={(e) => setName(e.target.value)}
                          />
                          {kind === 'book' && <span>{t('hosting.pickNeeded')}</span>}
                        </>
                      )}
                    </>
                  )}
                  {changed && (
                    <span role="status">
                      {t(linked ? 'hosting.pickRevised' : 'hosting.pickChanged')}
                    </span>
                  )}
                  {!!oldPage && !linked && !blocked && (
                    <span>{t('hosting.pickMove', { from: oldPage, to: page })}</span>
                  )}
                  {kind === 'module' && (!changed || detach !== undefined) && (
                    <span>
                      {t(
                        detach !== undefined
                          ? 'hosting.pickRemove'
                          : empty
                            ? 'entryLink.noEntries'
                            : linked
                              ? 'hosting.pickHistory'
                              : 'entryLink.effect'
                      )}
                    </span>
                  )}
                  {kind === 'module' && linked && !fixed && (
                    <button style={cancelBtn} onClick={() => void toggleDetach()}>
                      {t(detach === undefined ? 'hosting.pickDetach' : 'hosting.pickKeep')}
                    </button>
                  )}
                  <div className="hosting-actions">
                    {busy ? (
                      <span aria-live="polite" tabIndex={0}>
                        {t('hosting.pickBusy')}
                      </span>
                    ) : (
                      <>
                        <button style={cancelBtn} onClick={close}>
                          {t(unknown || created ? 'common.close' : 'common.cancel')}
                        </button>
                        {kind === 'book' && !fixed && (
                          <button style={cancelBtn} onClick={legacy}>
                            {t('hosting.pickGroupAction')}
                          </button>
                        )}
                        {created && (
                          <Link to={overview(created)}>
                            {t(isModule ? 'entryLink.enter' : 'hosting.pickView')}
                          </Link>
                        )}
                        {unknown && detach !== undefined ? (
                          <Link to={overview(target)}>
                            {t(isModule ? 'entryLink.enter' : 'hosting.pickView')}
                          </Link>
                        ) : unknown ? (
                          <button style={submitBtn} onClick={() => void confirm(true)}>
                            {t('hosting.pickRecheck')}
                          </button>
                        ) : linked && detach === undefined && !shared ? (
                          <Link style={submitBtn} to={overview(target)}>
                            {t(isModule ? 'entryLink.enter' : 'hosting.pickView')}
                          </Link>
                        ) : (
                          !blocked && (
                            <button
                              style={submitBtn}
                              disabled={!commandAllowed}
                              onClick={(e) => {
                                if (!e.currentTarget.closest('.is-closing')) void confirm()
                              }}
                            >
                              {!isModule && detach === undefined && (
                                <LuScroll size={14} aria-hidden="true" />
                              )}
                              {t(
                                detach !== undefined
                                  ? 'hosting.pickDetachConfirm'
                                  : oldPage
                                    ? 'hosting.pickUpdate'
                                    : created
                                      ? 'hosting.retry'
                                      : target === 'new'
                                        ? isModule
                                          ? 'entryLink.create'
                                          : 'hosting.pickCreate'
                                        : isModule
                                          ? 'entryLink.confirm'
                                          : 'hosting.pickAdd'
                              )}
                              {!isModule && <> · {t('hosting.pickOnly')}</>}
                            </button>
                          )
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </CharacterDialog>
  )
}
