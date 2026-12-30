import { useTranslation } from 'react-i18next'
import Floating from '../../components/Floating'
import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { LuPlug, LuRefreshCw, LuPencil } from 'react-icons/lu'
import api from '../../api/client'

type Config = { mode: string; model: string; baseUrl: string; hasKey: boolean; active: string }
export default function ModelForm({ scope }: { scope: string }) {
  const { t, i18n } = useTranslation()
  const [success, setSuccess] = useState(false)
  const url = '/table/model/' + scope
  const [saved, setSaved] = useState<Config>()
  const [draft, setDraft] = useState<Config>()
  const [key, setKey] = useState('')
  const [clear, setClear] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    api
      .get(url)
      .then((data) => setSaved(data as Config))
      .catch(() => setMessage(i18n.t('tableSettings.load')))
  }, [url, i18n])
  const cfg = draft ?? saved
  const pending = useRef<(() => void) | null>(null)
  const writes = useRef(Promise.resolve())
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const [attempt, retry] = useState(0)
  const keep = !!saved?.hasKey && saved.baseUrl === cfg?.baseUrl.trim()
  const valid =
    !!cfg &&
    (cfg.mode === 'inherit' ||
      (!!cfg.model.trim() &&
        (cfg.mode === 'model' || /^https?:\/\/[^\s]+$/i.test(cfg.baseUrl.trim()))))
  useEffect(() => {
    if (!draft || !valid || !saved) return
    const body = {
      mode: draft.mode,
      model: draft.model,
      baseUrl: draft.baseUrl,
      apiKey: draft.mode === 'custom' ? key.trim() || (keep && !clear ? null : '') : null,
    }
    function commit() {
      if (pending.current !== commit) return
      pending.current = null
      setSaving(true)
      writes.current = writes.current.then(async () => {
        try {
          const data = (await api.put(url, body)) as Config
          if (!pending.current) {
            setSaved(data)
            setDraft((prev) => (prev === draft ? undefined : prev))
            setKey((prev) => (prev === key ? '' : prev))
            setClear(false)
          }
        } catch (e) {
          setFailure(e instanceof Error ? e.message : i18n.t('tableSettings.save'))
        } finally {
          setSaving(false)
        }
      })
    }
    pending.current = commit
    const id = setTimeout(commit, 850)
    return () => {
      clearTimeout(id)
      if (pending.current === commit) pending.current = null
    }
  }, [draft, key, keep, clear, url, valid, saved, attempt, i18n])
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (pending.current || saving || failure) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saving, failure])
  useLayoutEffect(
    () => () => {
      pending.current?.()
    },
    []
  )
  if (!saved || !cfg)
    return <Floating text={message || t('common.loading')} busy={!message} error={!!message} />

  function edit(change: Partial<Config>) {
    setFailure('')
    if (
      change.mode &&
      change.mode !== 'custom' &&
      saved?.hasKey &&
      cfg?.mode === 'custom' &&
      !confirm(t('tableSettings.switch'))
    )
      return
    if (change.baseUrl !== undefined && key) setKey('')
    if (!('model' in change)) setModels([])
    setDraft({ ...cfg!, ...change })
    setMessage('')
  }
  async function submit(action: 'list' | 'test') {
    if (!cfg || busy) return
    setSuccess(false)
    setBusy(action === 'list' ? t('tableSettings.loading') : t('tableSettings.testing'))
    setMessage('')
    const body = {
      mode: cfg.mode,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      apiKey: cfg.mode === 'custom' ? key.trim() || (keep && !clear ? null : '') : null,
    }
    try {
      if (action === 'list') {
        const ids = (await api.post(url + '/models', body)) as string[]
        setSuccess(ids.length > 0)
        setModels(ids)
        setMessage(
          ids.length ? t('tableSettings.received', { total: ids.length }) : t('tableSettings.empty')
        )
      } else if (action === 'test') {
        await api.post(url + '/test', body)
        setSuccess(true)
        setMessage(t('tableSettings.ok'))
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t('tableSettings.fail'))
    } finally {
      setBusy('')
    }
  }
  return (
    <>
      <header className="settings-header ts-row">
        <div>
          <h1>{t('tableSettings.model')}</h1>
          <div className="settings-header-description">
            {failure
              ? t('tableSettings.save')
              : saving
                ? t('tableSettings.saving')
                : draft
                  ? valid
                    ? t('tableSettings.pending')
                    : t('tableSettings.required')
                  : saved.active || t('tableSettings.missing')}
          </div>
        </div>
        <div className="ts-row">
          <button
            disabled={!!busy}
            onClick={() => void submit('test')}
            aria-describedby="model-test-fee"
          >
            <LuPlug />
            {t('tableSettings.test')}
          </button>
          {failure && (
            <button
              onClick={() => {
                setFailure('')
                retry((n) => n + 1)
              }}
            >
              {t('common.tryAgain')}
            </button>
          )}
        </div>
      </header>
      <p id="model-test-fee" style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.5 }}>
        {t('tableSettings.fee')}
      </p>
      <Floating
        text={failure || busy || message}
        busy={!!busy}
        error={!!failure || (!!message && !success)}
      />
      <fieldset className="ts-model" disabled={!!busy}>
        {scope !== 'global' && (
          <label>
            {t('tableSettings.mode')}
            <select value={cfg.mode} onChange={(e) => edit({ mode: e.target.value })}>
              <option value="inherit">{t('tableSettings.follow')}</option>
              <option value="model">{t('tableSettings.override')}</option>
              <option value="custom">{t('tableSettings.custom')}</option>
            </select>
          </label>
        )}
        {cfg.mode === 'custom' && (
          <label>
            {t('tableSettings.url')}
            <input
              type="url"
              placeholder="https://api.example.com/v1"
              title="OpenAI 兼容服务的基础地址，通常包含 /v1"
              value={cfg.baseUrl}
              onChange={(e) => edit({ baseUrl: e.target.value })}
            />
          </label>
        )}
        {cfg.mode !== 'inherit' && (
          <div className="ts-model-row">
            <label htmlFor="ts-model-name">{t('tableSettings.modelName')}</label>
            <div className="ts-model-picker">
              {models.length ? (
                <>
                  <select
                    id="ts-model-name"
                    value={cfg.model}
                    onChange={(e) => edit({ model: e.target.value })}
                  >
                    {!models.includes(cfg.model) && (
                      <option value={cfg.model}>{cfg.model || t('tableSettings.choose')}</option>
                    )}
                    {models.map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                  <button
                    title={t('tableSettings.manual')}
                    aria-label={t('tableSettings.manual')}
                    onClick={() => {
                      setModels([])
                      setMessage('')
                    }}
                  >
                    <LuPencil />
                  </button>
                </>
              ) : (
                <input
                  id="ts-model-name"
                  value={cfg.model}
                  onChange={(e) => edit({ model: e.target.value })}
                />
              )}
              <button
                title={t('tableSettings.fetch')}
                aria-label={t('tableSettings.fetch')}
                onClick={() => void submit('list')}
              >
                <LuRefreshCw />
              </button>
            </div>
          </div>
        )}
        {cfg.mode === 'custom' && (
          <label>
            {t('tableSettings.key')}
            <input
              autoComplete="new-password"
              type="password"
              value={key}
              placeholder={
                keep && !clear ? t('tableSettings.savedKey') : t('tableSettings.optionalKey')
              }
              onChange={(e) => {
                setKey(e.target.value)
                edit({})
              }}
            />
          </label>
        )}
        {cfg.mode === 'custom' && keep && !key && (
          <button
            aria-pressed={clear}
            onClick={() => {
              if (!clear && !confirm(t('tableSettings.clear'))) return
              setClear(!clear)
              edit({})
            }}
          >
            {clear ? t('tableSettings.undo') : t('tableSettings.clearKey')}
          </button>
        )}
      </fieldset>

      {saved.hasKey && cfg.mode === 'custom' && !keep && !key && (
        <p>{t('tableSettings.baseChanged')}</p>
      )}
      <p>{t('tableSettings.disclosure')}</p>
    </>
  )
}
