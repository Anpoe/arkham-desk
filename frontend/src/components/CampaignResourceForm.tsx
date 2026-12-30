import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { LuScroll } from 'react-icons/lu'
import { campaigns } from '../api'
import type { AddToCampaignModalProps } from './AddToCampaignModal'
import Spinner from './Spinner'
import CharacterDialog from './characters/CharacterDialog'
import { inputStyle, cancelBtn, submitBtn } from './campaigns/campaignEditorShared'
import { TargetSummary, optionText, type Choice } from './campaigns/TargetSummary'

type Added = Parameters<AddToCampaignModalProps['onAdded']>[0]
export default function Form({
  resourceTitle,
  groupOnly,
  items,
  onClose,
  onAdded,
  actor,
}: AddToCampaignModalProps & { actor?: string }) {
  const { t } = useTranslation()
  const [list, setList] = useState<Choice[]>()
  const [target, choose] = useState('')
  const [scope, select] = useState('public')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [retry, reload] = useState(0)
  const [unknown, uncertain] = useState(false)
  const [actual, report] = useState('')
  const [preview, setPreview] = useState<{ id: string; scope: string; failed?: boolean }>()
  const [check, checkAgain] = useState(0)
  const [added, remember] = useState<Added>()
  const sending = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const cur = list?.find((c) => String(c.id) === target)
  const single = items.length === 1 ? items[0] : undefined
  const checking = !!single && !!cur && preview?.id !== target
  const existing = single && preview?.id === target ? preview.scope : ''
  const failed = single && preview?.id === target && preview.failed
  useEffect(() => {
    if (!target || !single) return
    let live = true
    campaigns
      .listResources(target)
      .then((rows) => {
        const match = rows.find(
          (r) => r.resource_type === single.resource_type && r.resource_id === single.resource_id
        )
        if (live) setPreview({ id: target, scope: match?.visibility || '' })
      })
      .catch(() => {
        if (live) setPreview({ id: target, scope: '', failed: true })
      })
    return () => {
      live = false
    }
  }, [target, single, check])
  const visibility = (v: string) => t('resources.vis_' + v)
  useEffect(() => {
    let live = true
    campaigns
      .list()
      .then((rows) => {
        if (!live) return
        const choices = (rows || []).filter(
          (c) =>
            actor &&
            c.owner_id === actor &&
            !c.locked &&
            !c.is_archived &&
            (!groupOnly || c.is_gm_campaign)
        )
        setList(choices)
        if (
          !groupOnly &&
          choices.length &&
          choices.filter((c) => c.name === choices[0].name).length === 1
        )
          choose(String(choices[0].id))
      })
      .catch(() => {
        if (live) fail('hosting.loadTargets')
      })
    return () => {
      live = false
    }
  }, [actor, groupOnly, retry])
  useEffect(() => {
    const box = body.current
    const el = box?.querySelector<HTMLElement>(
      busy ? '[aria-live]' : error ? '[role=alert]' : actual ? '[role=status]' : 'select'
    )
    el?.focus()
  }, [busy, error, actual, list])
  async function submit(checkOnly = false) {
    if (
      checking ||
      existing ||
      failed ||
      !cur ||
      sending.current ||
      actual ||
      (!checkOnly && unknown)
    )
      return
    sending.current = true
    setBusy(true)
    fail('')
    let sent = checkOnly
    let rows = added
    try {
      if (!checkOnly) {
        const latest = await campaigns.get(target)
        if (
          String(latest.id) !== target ||
          latest.owner_id !== actor ||
          latest.locked ||
          latest.is_archived ||
          !!latest.is_gm_campaign !== !!cur.is_gm_campaign ||
          latest.name !== cur.name
        )
          throw Error()
        sent = true
        try {
          rows = await campaigns.bulkAddResources(
            target,
            items.map((i) => ({ ...i, visibility: scope }))
          )
          remember(rows)
        } catch (e) {
          const status = (e as { status?: number }).status
          if (status && [400, 401, 403, 404, 409, 422].includes(status)) {
            sent = false
            throw e
          }
        }
      }
      const current = await campaigns.listResources(target)
      const matches = items.map((i) =>
        current.find((r) => r.resource_id === i.resource_id && r.resource_type === i.resource_type)
      )
      if (!matches.length || matches.some((r) => !r?.visibility)) throw Error()
      report([...new Set(matches.map((r) => visibility(r!.visibility!)))].join(' · '))
      uncertain(false)
    } catch {
      uncertain(sent)
      fail(sent ? 'hosting.pickUnknown' : 'hosting.pickRejected')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const finish = () => {
    if (sending.current) return
    if (actual && added) onAdded(added)
    else onClose()
  }
  const frozen = busy || unknown || !!actual
  return (
    <CharacterDialog
      title={t('hosting.pickTitle')}
      description={resourceTitle}
      maxWidth={460}
      onClose={busy ? undefined : finish}
    >
      {(close) => (
        <div
          ref={body}
          className="hosting-fields target-picker"
          aria-busy={busy}
          onKeyDownCapture={(e) => {
            if (busy && e.key === 'Tab') e.preventDefault()
          }}
        >
          {!list && !error && <Spinner size={20} />}
          {list &&
            (!list.length ? (
              <span>{t('addToCampaign.noCampaigns')}</span>
            ) : (
              <>
                <span>{t('addToCampaign.intro', { count: items.length })}</span>
                <label>
                  {t('addToCampaign.campaignLabel')}
                  <select
                    style={inputStyle}
                    disabled={frozen}
                    value={target}
                    onChange={(e) => {
                      setPreview(undefined)
                      choose(e.target.value)
                      fail('')
                    }}
                  >
                    <option value="" disabled>
                      {t(groupOnly ? 'hosting.pickGroup' : 'hosting.pickChooseAny')}
                    </option>
                    {list.map((c) => (
                      <option key={c.id} value={c.id}>
                        {optionText(c, list)}
                      </option>
                    ))}
                  </select>
                </label>
                <TargetSummary list={list} id={target} busy={busy} />
                {checking ? (
                  <span role="status">{t('hosting.pickReadback')}</span>
                ) : failed ? (
                  <div role="alert">
                    {t('hosting.pickLoad')}{' '}
                    <button
                      style={cancelBtn}
                      onClick={() => {
                        setPreview(undefined)
                        checkAgain(check + 1)
                      }}
                    >
                      {t('hosting.pickRetry')}
                    </button>
                  </div>
                ) : existing ? (
                  <span role="status">
                    {t('hosting.pickFound', { scope: visibility(existing) })}
                  </span>
                ) : (
                  !actual && (
                    <>
                      <label>
                        {t('campaignEditor.resources.visibilityLabel')}
                        <select
                          style={inputStyle}
                          disabled={frozen}
                          value={scope}
                          onChange={(e) => select(e.target.value)}
                        >
                          {['public', 'private', 'gm'].map((v) => (
                            <option key={v} value={v}>
                              {visibility(v)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <span>{t('hosting.pickRetained')}</span>
                    </>
                  )
                )}
              </>
            ))}
          {error && (
            <div role="alert" tabIndex={-1}>
              {t(error)}
            </div>
          )}
          {actual && (
            <div role="status" tabIndex={-1}>
              {t('hosting.pickFound', { scope: actual })}
            </div>
          )}
          <div className="hosting-actions">
            {busy ? (
              <span aria-live="polite" tabIndex={0}>
                {t('hosting.pickBusy')}
              </span>
            ) : (
              <>
                <button style={cancelBtn} onClick={close}>
                  {t(unknown || actual ? 'common.close' : 'common.cancel')}
                </button>
                {!list && error ? (
                  <button
                    style={submitBtn}
                    onClick={() => {
                      fail('')
                      reload(retry + 1)
                    }}
                  >
                    {t('hosting.pickRetry')}
                  </button>
                ) : unknown ? (
                  <button style={submitBtn} onClick={() => void submit(true)}>
                    {t('hosting.pickRecheck')}
                  </button>
                ) : (
                  !actual &&
                  !existing &&
                  !checking &&
                  !failed && (
                    <button
                      style={submitBtn}
                      disabled={!cur}
                      onClick={(e) => {
                        if (!e.currentTarget.closest('.is-closing')) void submit()
                      }}
                    >
                      <LuScroll size={14} aria-hidden="true" />
                      {t('addToCampaign.add')}
                    </button>
                  )
                )}
              </>
            )}
          </div>
        </div>
      )}
    </CharacterDialog>
  )
}
