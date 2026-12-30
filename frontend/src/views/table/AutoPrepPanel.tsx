import { prepRequestId } from './prepRequestId'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { LuBookOpen, LuPause, LuPlay, LuPlus, LuSparkles } from 'react-icons/lu'
import api from '../../api/client'
import { characters } from '../../api'
import { goldBtn, ghostBtn } from '../../components/characters/characterStyles'
import { useTable, type Actor, type Module } from './store'
import SheetPicker from './SheetPicker'
import { fromSheet } from './playHelpers'
import { compatible } from './sheet'
import './prepMeter.css'
import './autoPrep.css'

import ImageSource, { type Visual } from './PrepImageSource'
import PrepMapShelf from './PrepMapShelf'
import ImageShelf from './PrepImageShelf'
import { Delivery } from './PrepDelivery'
const phaseNames: Record<string, string> = {
  visual: '整理图片',
  read: '通读',
  plan: '主持分析',
  archive: '归档',
  review: '复核',
  rehearse: '推演',
  blocked: '待核对',
  delivered: '已整理',
}
function taskLabel(task: Task) {
  if (task.stage === 'blocked') return '待核对'
  if (task.stage && (task.state === 'running' || task.state === 'active'))
    return phaseNames[task.stage] ?? states[task.state]
  return states[task.state]
}
const base = '/table/prep-tasks'
type Provider = { model: string; service: string; endpoint: string }
type Task = {
  map_set_version?: string
  visual?: { checked: number; total: number; used: number; work?: unknown }
  stage?: string
  audit?: { cards: number }
  id: string
  draft_id: string
  state: string
  size: number
  offset: number
  page?: number
  progress?: number
  total?: number
  used: number
  reused: number
  pending?: string
  version: string
  issue?: string
  branch?: string
  created: number
  spec: {
    visual_only?: boolean
    visual_limit?: number
    automatic: boolean
    service: string
    structured?: boolean
    module: string
    document: string
    max_requests: number
    minutes: number
  }
  card?: {
    rules: string
    minutes: number
    minimum: number
    warnings: string[]
    blockers: string[]
    mapReady?: boolean
    materials: string
  }
}
type Member = { actor: Actor; updated?: string | null }
type Preview = {
  confirmation: string
  risks: string[]
  blockers: string[]
  checks: number
  untested?: number
  members: Member[]
}
const states: Record<string, string> = {
  waiting: '等待继续',
  active: '正在整理',
  running: '正在核对原文',
  assembling: '正在编制手册',
  paused: '已暂停',
  exhausted: '次数已用完',
  expired: '授权已到期',
  check_receipt: '等待核对回执',
  completed: '整理完成',
  launched: '已开团',
  cancelled: '已取消',
}
const live = ['active', 'running', 'assembling']

export default function Panel({ m }: { m: Module }) {
  const { savedRevision, syncBlocked, sessions, modules } = useTable()
  const docs = [...(m.documents ?? [])]
  if (m.source?.trim()) docs.unshift({ id: '@source', text: m.source, title: '原文' })
  const lastCard = sessions.find(
    (s) =>
      s.mode === 'solo' &&
      s.state.actors[0]?.link &&
      modules?.some((mod) => mod.id === s.moduleId && mod.system === m.system)
  )?.state.actors[0]?.link
  const [doc, select] = useState(docs.length === 1 ? docs[0].id : '')
  const [originalOnly, setOriginalOnly] = useState(false)
  const [external, setExternal] = useState(false)
  const [service, setService] = useState('')
  const [media, setMedia] = useState(false)
  const [allowMap, setAllowMap] = useState(false)
  const readyPlans = m.scenePlans?.filter(
    (p) => p?.ready === true && typeof p.trigger === 'string' && p.trigger.trim()
  )
  const hasMapPlans = readyPlans?.some((p) => p.kind === 'explore' || p.kind === 'battle')
  const hasMediaPlans = readyPlans?.some((p) => p.kind === 'panel' || p.kind === 'cue')
  const mapPlans = !originalOnly && hasMapPlans
  const mediaPlans = !originalOnly && hasMediaPlans
  const hasMap =
    !!m.mapVersion || [...(m.assets ?? []), ...(m.resources ?? [])].some((a) => a.kind === 'map')
  const hasMedia =
    m.assets?.some((a) => a.public) || m.resources?.some((a) => a.kind === 'audio' && a.public)
  const mapHint = mapPlans
    ? '在本机复用可用地图、主持标注和已设触发条件的探索与战斗方案，原图不发往备团模型。'
    : '在本机读取模组地图与编辑记录，原图不发往模型'
  const mediaHint = mediaPlans
    ? '复用可用的公开素材、音频和已设触发条件的互动道具与影音方案。实际展示仍需满足触发条件。'
    : undefined
  const [secret, setSecret] = useState('')
  const [provider, setProvider] = useState<Provider>()
  const [tasks, setTasks] = useState<Task[]>()
  const [chosen, choose] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [readingMaps, readMaps] = useState(false)
  const [imageOpen, readImages] = useState(false)
  const readingImages = imageOpen || readingMaps
  const [readingReport, readReport] = useState(false)
  const [unified, setUnified] = useState(true)
  const [visual, setVisual] = useState<Visual>()
  const [limit, setLimit] = useState(20)
  const [minutes, setMinutes] = useState(60)
  const [cards, setCards] = useState([''])
  const [preview, setPreview] = useState<Preview>()
  const [accept, setAccept] = useState(false)
  const [cancel, setCancel] = useState(false)
  const request = useRef({ signature: '', id: '' })
  const list = tasks?.filter(
    (t) =>
      (t.spec.automatic || t.spec.structured) && t.spec.module === m.id && t.state !== 'cancelled'
  )
  const task = chosen === undefined ? list?.[0] : list?.find((t) => t.id === chosen)
  const [parent, setParent] = useState('')
  const [diff, setDiff] = useState<{
    restore?: boolean
    changed: number
    preserved: number
    confirmation: string
    risks: string[]
  }>()
  const candidates = sessions.filter((s) =>
    list?.some(
      (t) => t.branch && t.draft_id === s.moduleId && t.spec.document === task?.spec.document
    )
  )
  const polling =
    !!task &&
    (live.includes(task.state) || (!task.spec.automatic && task.state === 'check_receipt'))
  const [retry, refresh] = useState(0)
  useEffect(() => {
    let alive = true
    void api
      .post(base + '/provider', {})
      .then((p) => {
        if (alive) setProvider(p as Provider)
      })
      .catch(() => {
        if (alive) setProvider(undefined)
      })
    return () => {
      alive = false
    }
  }, [retry])
  useEffect(() => {
    let alive = true
    let timer: number | undefined
    async function read() {
      try {
        const rows = (await api.post(base + '/overview', {})) as Task[]
        if (alive) {
          setTasks(rows)
          if (polling) timer = window.setTimeout(() => void read(), 1500)
        }
      } catch {
        if (alive) fail('无法读取备团任务，请检查桌面连接。')
      }
    }
    if (!busy) void read()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [polling, retry, busy])
  function reset(id: string) {
    setVisual(undefined)
    readMaps(false)
    readImages(false)
    readReport(false)
    choose(id)
    setAllowMap(false)
    setMedia(false)
    setSecret('')
    setParent('')
    setDiff(undefined)
    setPreview(undefined)
    setAccept(false)
    setCancel(false)
    fail('')
  }
  async function perform(action: string, outcome?: string) {
    if (busy) return
    setBusy(true)
    fail('')
    try {
      const revision = await savedRevision?.(true)
      if (action === 'create' || action === 'images') {
        const only = action === 'images'
        if ((only ? !visual : (!external && !provider) || !doc) || revision === undefined)
          throw Error('请先保存模组并配置模型。')
        const spec = {
          module: m.id,
          visual_only: only,
          document: doc === '*' ? docs[0].id : doc || '@source',
          extra_documents: doc === '*' ? docs.slice(1).map((d) => d.id) : [],
          ...(unified && visual ? visual : {}),
          original_only: originalOnly,
          unified,
          rebuild: unified && !!(m.entries.length || list?.some((t) => t.stage === 'delivered')),
          service: only ? visual?.visual_service : external ? service.trim() : provider?.service,
          max_requests: limit,
          minutes,
          automatic: !external,
          structured: external,
          allow_media: !!(hasMedia || mediaPlans) && media,
          allow_map: !!(hasMap || mapPlans) && allowMap,
          revision,
        }
        const signature = JSON.stringify(spec)
        if (signature !== request.current.signature)
          request.current = { signature, id: prepRequestId() }
        const row = (await api.post(base, { ...spec, request_id: request.current.id })) as Task
        request.current.signature = ''
        setTasks((prev) => [row, ...(prev ?? []).filter((t) => t.id !== row.id)])
        reset(row.id)
      } else if (task) {
        if (action === 'pair') {
          const result = (await api.post(base + '/' + task.id + '/pair', {
            service: task.spec.service,
          })) as { token: string }
          setSecret(result.token)
        } else if (action === 'update' || action === 'restore') {
          const result = (await api.post(base + '/' + task.id + '/update', {
            branch: parent,
            restore: action === 'restore' || diff?.restore,
            confirmation: diff?.confirmation,
          })) as NonNullable<typeof diff> & { branch?: string }
          if (result.branch) {
            window.location.assign('/play?session=' + encodeURIComponent(result.branch))
            return
          }
          setDiff(result)
        } else if (action === 'launch') {
          const members =
            preview?.members ??
            (await Promise.all(
              cards.map(async (id) => {
                const c = await characters.get(id)
                if (!compatible(m.system, c.schema_ref) || c.schema_missing)
                  throw Error('请重新选择与规则匹配的角色卡。')
                return { actor: fromSheet(m.system, c), updated: c.updated_at ?? null }
              })
            ))
          const result = (await api.post(base + '/' + task.id + '/launch', {
            version: task.version,
            members,
            confirmation: preview?.confirmation,
            accept_risk: accept,
          })) as Preview & { branch?: string }
          if (result.branch) {
            window.location.assign('/play?handoff=1&session=' + encodeURIComponent(result.branch))
            return
          }
          setPreview({ ...result, members })
          setAccept(false)
        } else {
          const row = (await api.post(
            base + '/' + task.id + '/' + action,
            outcome ? { request_id: task.pending, outcome } : undefined
          )) as Task
          setTasks((prev) => prev?.map((t) => (t.id === row.id ? row : t)))
          reset(action === 'cancel' ? '' : row.id)
        }
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作失败，请重试。')
    } finally {
      setBusy(false)
    }
  }
  const disabled = busy || !!syncBlocked
  const card = task?.card
  const problems = preview?.blockers ?? card?.blockers ?? []
  return (
    <div className="pt-root pt-stack auto-prep">
      <div className="pt-row">
        <strong>{m.title}</strong>
        {list?.length ? (
          <select
            aria-label="备团记录"
            disabled={busy}
            value={task?.id ?? ''}
            onChange={(e) => reset(e.target.value)}
          >
            <option value="">新任务</option>
            {list.map((t) => (
              <option key={t.id} value={t.id}>
                {new Date(t.created * 1000).toLocaleString(undefined, {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                · {taskLabel(t)}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {!imageOpen &&
        (task?.map_set_version ||
          (task?.state === 'completed' && task.visual) ||
          (!task && m.prepEdition)) && (
          <PrepMapShelf
            key={'maps-' + (task?.id || m.prepEdition)}
            id={task?.id || m.prepEdition!}
            onOpen={(v) => {
              readMaps(v)
              if (!v) refresh((n) => n + 1)
            }}
          />
        )}
      {!readingMaps && (m.visualTask || task?.visual) && (
        <ImageShelf
          onOpen={readImages}
          key={'images-' + (task?.visual ? task.id : m.visualTask)}
          id={task?.visual ? task.id : m.visualTask!}
        />
      )}
      {!readingImages && task?.visual?.work != null && (
        <span>
          图像检查 {task.visual.checked}/{task.visual.total} 页 · 外发 {task.visual.used} 次
        </span>
      )}
      {!readingImages && tasks && !task && unified && doc !== '*' && (doc || !docs.length) && (
        <ImageSource
          key={[doc || '@source', external, service].join(':')}
          m={m}
          doc={doc || '@source'}
          external={external}
          service={service}
          change={setVisual}
          imported={() => select('@source')}
        />
      )}
      {visual && !task && !readingImages && (
        <button
          type="button"
          style={ghostBtn}
          disabled={disabled}
          onClick={() => void perform('images')}
        >
          仅整理图片 · 不重备正文
        </button>
      )}
      {!tasks && !error && <span role="status">读取中…</span>}
      {!readingImages &&
        tasks &&
        !task &&
        (!docs.length ? (
          <>
            <label className="lb-field">
              执行方式
              <select
                value={external ? 'mcp' : 'local'}
                onChange={(e) => {
                  setVisual(undefined)
                  setExternal(e.target.value === 'mcp')
                }}
              >
                <option value="local">已配置的视觉模型</option>
                <option value="mcp">外部 MCP</option>
              </select>
            </label>
            {external && (
              <label className="lb-field">
                外部服务
                <input
                  value={service}
                  onChange={(e) => {
                    setVisual(undefined)
                    setService(e.target.value)
                  }}
                />
              </label>
            )}
            <div className="pt-row">
              完整备团需要原文
              <Link to={'/prep?step=file&module=' + encodeURIComponent(m.id)}>
                <LuBookOpen />
                导入原文
              </Link>
            </div>
          </>
        ) : (
          <form
            className="pt-stack"
            onSubmit={(e) => {
              e.preventDefault()
              void perform('create')
            }}
          >
            <label className="lb-field">
              授权原文
              <select
                value={doc}
                required
                onChange={(e) => {
                  setVisual(undefined)
                  select(e.target.value)
                }}
              >
                {docs.length > 1 && (
                  <option disabled value="">
                    选择授权范围
                  </option>
                )}
                {docs.length > 1 && docs.length <= 100 && (
                  <option value="*">全部 {docs.length} 份原文</option>
                )}
                {docs.map((d, i) => (
                  <option value={d.id} key={d.id}>
                    {d.id === '@source' ? '本地或手动原文' : '文档 ' + (i + 1)} ·{' '}
                    {d.text.length.toLocaleString()} 字{d.first ? ' · 第 ' + d.first + ' 页起' : ''}
                  </option>
                ))}
              </select>
            </label>
            {!!(m.entries.length || readyPlans?.length) && (
              <label className="lb-field">
                {m.entries.length ? '已有条目' : '已有方案'}
                <select
                  value={originalOnly ? 'original' : 'check'}
                  onChange={(e) => {
                    setOriginalOnly(e.target.value === 'original')
                    if (hasMapPlans) setAllowMap(false)
                    if (hasMediaPlans) setMedia(false)
                  }}
                >
                  <option value="check">本机核对，冲突时暂停</option>
                  <option value="original">仅用原文另建草稿</option>
                </select>
              </label>
            )}
            <label
              className="lb-field"
              title="完整备团按选中原文通读、分析、归档、复核和推演，可另存为独立副本"
            >
              备团方式
              <select
                value={unified ? 'full' : 'book'}
                onChange={(e) => {
                  setVisual(undefined)
                  setUnified(e.target.value === 'full')
                }}
              >
                <option value="full">完整备团 · 条目与手册</option>
                <option value="book">快速整理 · 仅手册</option>
              </select>
            </label>
            <div className="auto-limits">
              <label className="lb-field" title="最多 1000 次，复用已有结果不计次数">
                请求上限
                <input
                  type="number"
                  required
                  min={1}
                  max={1000}
                  value={limit || ''}
                  onChange={(e) => setLimit(Number(e.target.value))}
                />
              </label>
              <label className="lb-field" title="最长 480 分钟，暂停期间仍计时">
                授权分钟
                <input
                  type="number"
                  required
                  min={1}
                  max={480}
                  value={minutes || ''}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                />
              </label>
            </div>
            <label className="lb-field">
              执行方式
              <select
                value={external ? 'mcp' : 'local'}
                onChange={(e) => {
                  setVisual(undefined)
                  setExternal(e.target.value === 'mcp')
                }}
              >
                <option value="local">已配置的备团模型</option>
                <option value="mcp">专用 MCP 客户端</option>
              </select>
            </label>
            {(hasMap || mapPlans) && (
              <label className="pt-row" title={mapHint}>
                <input
                  type="checkbox"
                  aria-description={mapHint}
                  checked={allowMap}
                  onChange={(e) => setAllowMap(e.target.checked)}
                />
                {mapPlans
                  ? hasMap
                    ? '复用地图、标注与已就绪方案'
                    : '复用已就绪探索与战斗方案'
                  : '复用本团地图与主持标注'}
              </label>
            )}
            {(hasMedia || mediaPlans) && (
              <label className="pt-row" title={mediaHint}>
                <input
                  type="checkbox"
                  aria-description={mediaHint}
                  checked={media}
                  onChange={(e) => setMedia(e.target.checked)}
                />
                {mediaPlans
                  ? hasMedia
                    ? '复用公开素材与已就绪方案'
                    : '复用已就绪互动与影音方案'
                  : '复用已公开的场景素材与音频'}
              </label>
            )}
            {external ? (
              <>
                <label className="lb-field">
                  授权服务
                  <input
                    required
                    maxLength={100}
                    value={service}
                    onChange={(e) => {
                      setVisual(undefined)
                      setService(e.target.value)
                    }}
                  />
                </label>
                <div>专用客户端可读取所选原文。次数只限制领取，外部费用和服务身份无法核验。</div>
              </>
            ) : provider ? (
              <div className="auto-consent">
                所选原文将发送至 <b>{provider.model}</b> · {provider.endpoint}
                ，可能产生费用。关闭面板后继续执行。
              </div>
            ) : (
              <Link to="/table-settings?tab=model&feature=prep">配置备团模型</Link>
            )}
            <button
              style={goldBtn}
              disabled={disabled || (external ? !service.trim() : !provider) || !doc}
            >
              <LuSparkles />
              {unified && (m.entries.length > 0 || list?.some((t) => t.stage === 'delivered'))
                ? '授权重新备团'
                : '授权并开始'}
            </button>
          </form>
        ))}
      {!readingImages && task && (
        <div className="pt-stack fade-in" key={task.id}>
          {!readingReport && (
            <div className="pt-row" role="status">
              <b>
                {taskLabel(task)}
                {task.state === 'running' && task.page ? ' · 第 ' + task.page + ' 页' : ''}
              </b>
              <span title={task.total ? `已整理 ${task.progress} / ${task.total} 段` : undefined}>
                {Math.floor((100 * task.offset) / task.size)}%
              </span>
              <span>
                {task.spec.visual_only
                  ? '图像外发 ' + task.visual?.used + ' / ' + task.spec.visual_limit
                  : '请求 ' + task.used + ' / ' + task.spec.max_requests}
              </span>
              {task.reused > 0 && <span>复用 {task.reused} 段</span>}
            </div>
          )}
          {!task.audit && task.state !== 'completed' && (
            <progress aria-label="整理进度" value={task.offset} max={task.size} />
          )}
          {!task.spec.automatic &&
            ['waiting', 'active', 'check_receipt', 'paused'].includes(task.state) && (
              <>
                <div className="pt-row">
                  <button disabled={busy} onClick={() => void perform('pair')}>
                    {task.state === 'waiting' ? '生成配对密钥' : '更换密钥并使旧密钥失效'}
                  </button>
                  {task.state !== 'waiting' && (
                    <button disabled={busy} onClick={() => void perform('revoke')}>
                      撤销连接
                    </button>
                  )}
                </div>
                {secret && (
                  <>
                    <label className="lb-field">
                      MCP 地址
                      <input
                        readOnly
                        value={window.location.origin + '/api/table/prep/mcp'}
                        onFocus={(e) => e.target.select()}
                      />
                    </label>
                    <label className="lb-field">
                      Bearer 密钥
                      <input
                        type="password"
                        readOnly
                        value={secret}
                        onFocus={(e) => e.target.select()}
                      />
                    </label>
                    <button
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(secret)
                          .then(() => setSecret(''))
                          .catch(() => fail('请在密钥框内手动复制。'))
                      }
                    >
                      复制并隐藏密钥
                    </button>
                  </>
                )}
              </>
            )}
          {task.audit && task.state === 'completed' && (
            <Delivery
              key={task.id}
              onExpand={readReport}
              id={task.id}
              count={task.audit.cards}
              disabled={disabled}
            />
          )}
          {task.issue && <div role="alert">{task.issue}</div>}
          {!readingReport &&
            (task.branch ? (
              <a href={'/play?session=' + encodeURIComponent(task.branch)}>进入已有存档</a>
            ) : (
              <>
                {task.state === 'check_receipt' && (
                  <div className="pt-stack">
                    <span>请核对服务账单，重复请求可能再次计费。请求编号 {task.pending}</span>
                    <div className="pt-row">
                      <button disabled={busy} onClick={() => void perform('resolve', 'charged')}>
                        计入一次并继续
                      </button>
                      <button disabled={busy} onClick={() => void perform('resolve', 'not_sent')}>
                        确认未发送
                      </button>
                    </div>
                  </div>
                )}
                {card && (
                  <>
                    <div className="pt-row">
                      <b>{card.rules}</b>
                      <span>{card.minutes ? '约 ' + card.minutes + ' 分钟' : '时长待定'}</span>
                      <span>建议 {card.minimum} 人起</span>
                      <span>{card.materials}版</span>
                      {card.mapReady && <span>探索起点已设</span>}
                    </div>
                    {card.warnings.length > 0 && <div>内容提示 · {card.warnings.join('、')}</div>}
                    {problems.length > 0 && (
                      <div role="alert">{problems.join('、')}。请核对资料后新建任务。</div>
                    )}
                    {!card.blockers.length && candidates.length > 0 && (
                      <label className="lb-field">
                        开团方式
                        <select
                          disabled={busy}
                          value={parent}
                          onChange={(e) => {
                            setParent(e.target.value)
                            setDiff(undefined)
                            setPreview(undefined)
                          }}
                        >
                          <option value="">创建新冒险</option>
                          {candidates.map((s) => (
                            <option key={s.id} value={s.id}>
                              更新 · {s.title} · {s.id.slice(-6)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {parent && (
                      <>
                        {diff && (
                          <div role="status">
                            {diff.restore ? (
                              '恢复到本次更新前的主持资料，不改变已保存的行动。'
                            ) : (
                              <>
                                更新 {diff.changed} 项，保留 {diff.preserved}{' '}
                                项既有事实。旧版快照会保留。
                              </>
                            )}
                            {diff.risks.join('、')}
                          </div>
                        )}
                        <button
                          style={goldBtn}
                          disabled={disabled}
                          onClick={() => void perform('update')}
                        >
                          {diff?.restore ? '确认恢复旧版' : diff ? '确认更新存档' : '预览变更'}
                        </button>
                        {diff ? (
                          <button disabled={busy} onClick={() => setDiff(undefined)}>
                            返回
                          </button>
                        ) : (
                          <button
                            disabled={busy}
                            style={ghostBtn}
                            onClick={() => void perform('restore')}
                          >
                            核对可恢复的旧版
                          </button>
                        )}
                      </>
                    )}
                    {!parent && !card.blockers.length && (
                      <>
                        {lastCard && !cards[0] && !cards.includes(lastCard.id) && (
                          <button
                            disabled={busy}
                            style={ghostBtn}
                            onClick={() => setCards([lastCard.id, ...cards.slice(1)])}
                          >
                            使用上次的角色 · {lastCard.name}
                          </button>
                        )}
                        {cards.map((id, i) => (
                          <div className="pt-row lb-person" key={i}>
                            <strong>{i ? '队友 ' + i : '我的角色'}</strong>
                            <SheetPicker
                              system={m.system}
                              value={id}
                              disabled={busy}
                              exclude={cards.filter((_, j) => j !== i)}
                              change={(v) => {
                                setPreview(undefined)
                                setCards(cards.map((c, j) => (i === j ? v : c)))
                              }}
                            />
                            {i > 0 && (
                              <button
                                disabled={busy}
                                onClick={() => {
                                  setPreview(undefined)
                                  setCards(cards.filter((_, j) => j !== i))
                                }}
                              >
                                移除
                              </button>
                            )}
                          </div>
                        ))}
                        {cards.length < 8 && (
                          <button
                            style={ghostBtn}
                            disabled={busy}
                            onClick={() => {
                              setPreview(undefined)
                              setCards([...cards, ''])
                            }}
                          >
                            <LuPlus />
                            添加队友
                          </button>
                        )}
                        {preview && (
                          <div role="status">
                            已核对开场和 {preview.checks} 项检定、事件与战斗
                            {preview.untested ? ` · 另有 ${preview.untested} 项未试跑` : ''}
                          </div>
                        )}
                        {preview && preview.risks.length > 0 && (
                          <label className="pt-row">
                            <input
                              type="checkbox"
                              checked={accept}
                              onChange={(e) => setAccept(e.target.checked)}
                            />
                            接受原作风险 · {preview.risks.join('、')}
                          </label>
                        )}
                        <button
                          style={goldBtn}
                          disabled={
                            disabled ||
                            cards.some((c) => !c) ||
                            !!problems.length ||
                            !!(preview?.risks.length && !accept)
                          }
                          onClick={() => void perform('launch')}
                        >
                          <LuPlay />
                          {preview ? '开始冒险' : '核对队伍并试跑'}
                        </button>
                        {preview && (
                          <button
                            style={ghostBtn}
                            disabled={busy}
                            onClick={() => setPreview(undefined)}
                          >
                            重新核对
                          </button>
                        )}
                      </>
                    )}
                  </>
                )}
                <div className="pt-row">
                  {polling && task.state !== 'assembling' && (
                    <button disabled={busy} onClick={() => void perform('pause')}>
                      <LuPause />
                      暂停
                    </button>
                  )}
                  {(task.state === 'paused' ||
                    (task.spec.automatic && task.state === 'waiting')) && (
                    <button disabled={disabled} onClick={() => void perform('resume')}>
                      <LuPlay />
                      继续
                    </button>
                  )}
                  {!cancel ? (
                    <button disabled={busy} style={ghostBtn} onClick={() => setCancel(true)}>
                      取消任务
                    </button>
                  ) : (
                    <>
                      <span>取消后无法继续，保留原模组。</span>
                      <button disabled={busy} onClick={() => void perform('cancel')}>
                        确认取消
                      </button>
                      <button onClick={() => setCancel(false)}>返回</button>
                    </>
                  )}
                </div>
              </>
            ))}
          {!readingReport &&
            ['exhausted', 'expired', 'completed', 'launched', 'paused'].includes(task.state) && (
              <button style={ghostBtn} disabled={busy} onClick={() => reset('')}>
                {task.stage ? '新建任务' : '新建任务并复用已有结果'}
              </button>
            )}
        </div>
      )}
      {error && (
        <div className="pt-row" role="alert">
          {error}
          <button
            onClick={() => {
              fail('')
              refresh((n) => n + 1)
            }}
          >
            刷新
          </button>
        </div>
      )}
    </div>
  )
}
