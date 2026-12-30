import { useEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { client, campaigns, type Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import Spinner from '../Spinner'
import { cancelBtn, deleteBtn, submitBtn } from './campaignEditorShared'
import { drafts, getView } from './HostActions'

type Impact = Schema<'CampaignImpact'>
type Props = {
  cid: string
  actor: string
  mode: Impact['mode']
  onCancel: () => void
  onDone: () => void
}
export default function HostImpact({ cid, actor, mode, onCancel, onDone }: Props) {
  const { t } = useTranslation()
  const [snapshot, setSnapshot] = useState<Impact | null>(null)
  const [version, reload] = useState(0)
  const [agreed, agree] = useState(false)
  const [saving, save] = useState(false)
  const [problem, setProblem] = useState('')
  const deleting = mode === 'delete'
  const localDrafts = drafts(actor).filter((d) => d.cid === cid).length
  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const next = await client.get('/campaigns/{campaign_id}/hosting/impact', {
          path: { campaign_id: cid },
          query: { mode },
        })
        if (!active) return
        if (next.actor !== actor || next.campaign_id !== cid || next.mode !== mode)
          throw Error('target')
        setSnapshot(next)
      } catch {
        if (active) setProblem('hosting.previewError')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [actor, cid, mode, version])
  const needsCheck = deleting ? !!snapshot?.active : !!snapshot?.exposures.length
  const committed = useRef(false)
  const submit = async (close: () => void) => {
    if (!snapshot || snapshot.blocked || saving || (needsCheck && !agreed)) return
    save(true)
    const path = { campaign_id: cid }
    const approval = {
      issued: snapshot.issued,
      proof: snapshot.proof,
      remove_open: deleting ? snapshot.active : null,
      narrow: !deleting && agreed,
    }
    try {
      if (deleting) {
        await client.delete('/campaigns/{campaign_id}', { path, body: approval })
        const missing = await campaigns.get(cid).then(
          () => false,
          (e: { status?: number }) => e.status === 404
        )
        const recent = await client.get('/campaigns/hosting/recent')
        if (
          !missing ||
          recent.actor !== actor ||
          recent.creations.some((r) => r.campaign_id === cid)
        )
          throw Error('unconfirmed')
      } else {
        await client.post('/campaigns/{campaign_id}/convert-to-group', { path, body: { approval } })
        const [campaign, play] = await Promise.all([campaigns.get(cid), getView(cid)])
        if (
          !campaign.is_gm_campaign ||
          !play.converted ||
          play.actor !== actor ||
          play.writable ||
          play.campaign_id !== cid
        )
          throw Error('unconfirmed')
      }
      committed.current = true
      close()
    } catch (e) {
      setSnapshot(null)
      agree(false)
      setProblem((e as { status?: number }).status === 409 ? 'hosting.repreview' : 'hosting.verify')
      save(false)
    }
  }
  return createPortal(
    <CharacterDialog
      maxWidth={530}
      title={t('hosting.impact')}
      onClose={saving ? undefined : () => (committed.current ? onDone() : onCancel())}
    >
      {(close) => (
        <div className="hosting-fields">
          {problem ? (
            <div role="alert">
              {t(problem)}{' '}
              <button
                style={cancelBtn}
                onClick={() => {
                  setProblem('')
                  reload((n) => n + 1)
                }}
              >
                {t('hosting.refresh')}
              </button>
            </div>
          ) : !snapshot ? (
            <Spinner />
          ) : (
            <>
              <strong>
                {snapshot.name} · {cid.slice(0, 8)}
              </strong>
              <span>{t('hosting.summaryCount', { ...snapshot })}</span>
              <span>{t('hosting.resourceCount', { ...snapshot })}</span>
              {deleting && <span>{t('hosting.uploadCount', { ...snapshot })}</span>}
              {snapshot.blocked ? (
                <div role="alert">
                  {t(
                    snapshot.blocked === 'open'
                      ? 'hosting.finishFirst'
                      : 'hosting.' + snapshot.blocked,
                    { n: snapshot.number }
                  )}
                </div>
              ) : (
                <>
                  <div>{t(deleting ? 'hosting.removed' : 'hosting.private')}</div>
                  <div>
                    {localDrafts > 0 && t('hosting.localCount', { count: localDrafts })}{' '}
                    {t('hosting.exportBefore')}
                  </div>
                  {!deleting &&
                    snapshot.exposures.map((x, i) => (
                      <span key={i}>
                        {x.kind} · {x.label} · {x.visibility}
                      </span>
                    ))}
                  {needsCheck && (
                    <label className="hosting-check">
                      <input
                        type="checkbox"
                        checked={agreed}
                        disabled={saving}
                        onChange={(e) => agree(e.target.checked)}
                      />
                      {deleting
                        ? t('hosting.removeOpen', { n: snapshot.number })
                        : t('hosting.narrow')}
                    </label>
                  )}
                </>
              )}
            </>
          )}
          <div className="hosting-actions">
            <button style={cancelBtn} disabled={saving} onClick={close}>
              {t('campaignEditor.cancel')}
            </button>
            {snapshot && !snapshot.blocked && (
              <button
                disabled={saving || (needsCheck && !agreed)}
                style={deleting ? deleteBtn : submitBtn}
                onClick={() => void submit(close)}
              >
                {saving ? t('hosting.running') : t(deleting ? 'hosting.remove' : 'hosting.convert')}
              </button>
            )}
          </div>
        </div>
      )}
    </CharacterDialog>,
    document.body
  )
}
