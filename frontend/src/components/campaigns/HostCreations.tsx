import { getView, writeAction } from './HostActions'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { client, campaigns, type Schema } from '../../api'
import Spinner from '../Spinner'
import { cancelBtn } from './campaignEditorShared'

const recent = () => client.get('/campaigns/hosting/recent')
const key = (id: string) => 'arkham:pending-create:' + id
function pending(id: string): Schema<'NewCampaign'> | null {
  return JSON.parse(localStorage.getItem(key(id)) || 'null')
}

export async function createBlank(
  id: string,
  campaign: Schema<'CampaignCreate'>,
  intent: 'host' | 'create' = 'create',
  required_books: Schema<'RequiredBook'>[] = []
) {
  const context = await recent()
  if (context.actor !== id || !context.writable) throw Error('account')
  if (pending(id)) throw Error('pending')
  const body = {
    actor: id,
    generation: context.generation,
    request_id: crypto.randomUUID(),
    campaign,
    required_books,
    intent,
  }
  localStorage.setItem(key(id), JSON.stringify(body))
  const receipt = await client.post('/campaigns/hosting/create', { body })
  const saved = await campaigns.get(receipt.campaign_id)
  if (saved.owner_id !== id || saved.id !== receipt.campaign_id) throw Error('account')
  if (intent === 'host') {
    const view = await getView(saved.id)
    if (view.actor !== id || view.generation !== body.generation || view.revision !== 0)
      throw Error('changed')
    await writeAction(view, { action: 'start', request_id: receipt.open_request! })
  }
  if (pending(id)?.request_id === body.request_id) localStorage.removeItem(key(id))
  return saved
}

export default function History({ actor }: { actor: string }) {
  const { t } = useTranslation()
  const [data, setData] = useState<Schema<'Recent'> | null>(null)
  const [failed, setFailed] = useState(false)
  const [deleted, showDeleted] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [saved, setSaved] = useState<Schema<'NewCampaign'> | null>(null)
  useEffect(() => {
    let active = true
    recent()
      .then((r) => {
        if (!active || r.actor !== actor) return
        setData(r)
        let p: Schema<'NewCampaign'> | null = null
        try {
          p = pending(actor)
        } catch {
          setSaved(null)
          return
        }
        if (p && r.deleted.includes(p.request_id)) {
          localStorage.removeItem(key(actor))
          showDeleted(true)
          setSaved(null)
        } else if (p && r.creations.some((item) => item.request_id === p.request_id)) {
          localStorage.removeItem(key(actor))
          setSaved(null)
        } else setSaved(p)
        setFailed(false)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [actor, refresh])
  if (failed)
    return (
      <div role="alert">
        {t('hosting.check')}{' '}
        <button style={cancelBtn} onClick={() => setRefresh((x) => x + 1)}>
          {t('hosting.retry')}
        </button>
      </div>
    )
  if (!data) return <Spinner />
  return (
    <>
      {deleted && <div role="status">{t('hosting.deleted')}</div>}
      {saved && (
        <div role="alert">
          {saved.campaign.name} · {t('hosting.check')}
          {saved.generation === data.generation && data.writable && (
            <button
              style={cancelBtn}
              onClick={() => {
                setData(null)
                void client
                  .post('/campaigns/hosting/create', { body: saved })
                  .then(() => setRefresh((x) => x + 1))
                  .catch(() => setFailed(true))
              }}
            >
              {t('hosting.retry')}
            </button>
          )}
          <button
            style={cancelBtn}
            onClick={() => {
              if (pending(actor)?.request_id === saved.request_id)
                localStorage.removeItem(key(actor))
              setSaved(null)
            }}
          >
            {t('hosting.abandon')}
          </button>
        </div>
      )}
      {!data.creations.length && !saved && <p>{t('hosting.empty')}</p>}
      {data.creations.map((c) => (
        <Link
          key={c.request_id}
          to={'/campaigns/' + c.campaign_id + '/overview'}
          style={{
            display: 'block',
            padding: '12px 0',
            borderBottom: '1px solid var(--border)',
            color: 'var(--gold)',
            overflowWrap: 'anywhere',
          }}
        >
          {c.name} {c.system && ' · ' + c.system} · {new Date(c.created!).toLocaleString()} ·{' '}
          {c.last_number
            ? t(c.active ? 'hosting.active' : 'hosting.ended', { n: c.last_number })
            : t('hosting.view')}{' '}
          · {c.campaign_id.slice(0, 8)}
        </Link>
      ))}
    </>
  )
}
