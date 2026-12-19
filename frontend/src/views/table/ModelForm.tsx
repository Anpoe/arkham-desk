import Floating from '../../components/Floating'
import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { LuPlug, LuRefreshCw, LuPencil } from 'react-icons/lu'
import api from '../../api/client'

type Config = { mode: string; model: string; baseUrl: string; hasKey: boolean; active: string }
export default function ModelForm({ scope }: { scope: string }) {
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
      .catch(() => setMessage('读取模型配置失败，请刷新重试。'))
  }, [url])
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
          setFailure(e instanceof Error ? e.message : '配置保存失败')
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
  }, [draft, key, keep, clear, url, valid, saved, attempt])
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
    return <Floating text={message || '读取中…'} busy={!message} error={!!message} />

  function edit(change: Partial<Config>) {
    setFailure('')
    if (
      change.mode &&
      change.mode !== 'custom' &&
      saved?.hasKey &&
      cfg?.mode === 'custom' &&
      !confirm('切换后会清除此项独立配置和密钥，继续吗？')
    )
      return
    if (change.baseUrl !== undefined && key) setKey('')
    if (!('model' in change)) setModels([])
    setDraft({ ...cfg!, ...change })
    setMessage('')
  }
  async function submit(action: 'list' | 'test') {
    if (!cfg || busy) return
    setBusy(action === 'list' ? '拉取中…' : '测试中…')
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
        setModels(ids)
        setMessage(
          ids.length ? '已拉取 ' + ids.length + ' 个模型' : '服务未返回可用模型，请手动填写。'
        )
      } else if (action === 'test') {
        await api.post(url + '/test', body)
        setMessage('连接成功')
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '请求失败')
    } finally {
      setBusy('')
    }
  }
  return (
    <>
      <header className="settings-header ts-row">
        <div>
          <h1>模型服务</h1>
          <div className="settings-header-description">
            {failure
              ? '保存失败'
              : saving
                ? '保存中…'
                : draft
                  ? valid
                    ? '等待自动保存'
                    : '请补全配置'
                  : saved.active || '未配置模型'}
          </div>
        </div>
        <div className="ts-row">
          <button
            disabled={!!busy}
            onClick={() => void submit('test')}
            title="仅发送数字 1，最多生成 1 个 token，输入仍可能计费"
            aria-label="测试连接，最多输出 1 个 token，输入仍可能计费"
          >
            <LuPlug />
            测试连接
          </button>
          {failure && (
            <button
              onClick={() => {
                setFailure('')
                retry((n) => n + 1)
              }}
            >
              重试
            </button>
          )}
        </div>
      </header>
      <Floating
        text={failure || busy || message}
        busy={!!busy}
        error={!!failure || (!!message && !/^(连接成功|已保存|已拉取)/.test(message))}
      />
      <fieldset className="ts-model" disabled={!!busy}>
        {scope !== 'global' && (
          <label>
            配置方式
            <select value={cfg.mode} onChange={(e) => edit({ mode: e.target.value })}>
              <option value="inherit">沿用全局</option>
              <option value="model">仅更换模型</option>
              <option value="custom">独立配置</option>
            </select>
          </label>
        )}
        {cfg.mode === 'custom' && (
          <label>
            服务地址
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
            <label htmlFor="ts-model-name">模型名称</label>
            <div className="ts-model-picker">
              {models.length ? (
                <>
                  <select
                    id="ts-model-name"
                    value={cfg.model}
                    onChange={(e) => edit({ model: e.target.value })}
                  >
                    {!models.includes(cfg.model) && (
                      <option value={cfg.model}>{cfg.model || '选择模型'}</option>
                    )}
                    {models.map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                  <button
                    title="手动填写"
                    aria-label="手动填写"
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
                title="拉取可用模型"
                aria-label="拉取可用模型"
                onClick={() => void submit('list')}
              >
                <LuRefreshCw />
              </button>
            </div>
          </div>
        )}
        {cfg.mode === 'custom' && (
          <label>
            访问密钥
            <input
              autoComplete="new-password"
              type="password"
              value={key}
              placeholder={keep && !clear ? '已保存，留空保留' : '免鉴权服务可留空'}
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
              if (!clear && !confirm('确认清除已保存的密钥？')) return
              setClear(!clear)
              edit({})
            }}
          >
            {clear ? '撤销清除' : '清除密钥'}
          </button>
        )}
      </fieldset>

      {saved.hasKey && cfg.mode === 'custom' && !keep && !key && (
        <p>地址已更改，旧密钥不会沿用。需要鉴权时请重新填写。</p>
      )}
      <p>调用模型时，相关模组内容、角色或对话会发送至所选服务。</p>
    </>
  )
}
