import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { characters } from '../../../api'

type Card = NonNullable<Awaited<ReturnType<typeof characters.list>>['characters']>[number]

export default function CharacterImages({ onFile }: { onFile: (file: File) => void }) {
  const { t } = useTranslation()
  const [cards, setCards] = useState<Card[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [attempt, retry] = useState(0)
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    let cancelled = false
    characters
      .list()
      .then((result) => {
        if (!cancelled) setCards((result.characters ?? []).filter((card) => card.portrait_path))
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      request.current?.abort()
    }
  }, [attempt])

  async function pick(url: string) {
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new Error()
      const blob = await response.blob()
      if (!controller.signal.aborted)
        onFile(new File([blob], 'portrait.' + blob.type.split('/')[1], { type: blob.type }))
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ overflowY: 'auto', color: 'var(--text-dim)', fontSize: 13 }}>
      {failed ? (
        <div role="alert">
          {t('tokenEditor.source.failed')}{' '}
          <button
            type="button"
            onClick={() => {
              setFailed(false)
              setCards(null)
              retry(attempt + 1)
            }}
          >
            {t('tokenEditor.source.retry')}
          </button>
        </div>
      ) : !cards || busy ? (
        <span role="status">{t('common.loading')}</span>
      ) : (
        !cards.length && t('tokenEditor.source.noImages')
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill,minmax(min(120px,100%),1fr))',
          gap: 10,
        }}
      >
        {cards?.map((card) => {
          const url = characters.portraitUrl(card.id, card.portrait_version)
          return (
            <button
              key={card.id}
              type="button"
              title={[card.name, card.campaign_name, card.owner_name].filter(Boolean).join(' · ')}
              disabled={busy}
              onClick={() => void pick(url)}
              style={{
                background: 'var(--bg-card)',
                color: 'var(--text)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: 6,
                cursor: 'pointer',
                overflowWrap: 'anywhere',
              }}
            >
              <img
                src={url}
                alt=""
                loading="lazy"
                style={{
                  width: '100%',
                  aspectRatio: '1',
                  objectFit: 'contain',
                  display: 'block',
                  marginBottom: 6,
                }}
              />
              {card.name}
            </button>
          )
        })}
      </div>
    </div>
  )
}
