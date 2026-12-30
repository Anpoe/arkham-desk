import { LuClock, LuGitBranch, LuMapPin } from 'react-icons/lu'
import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { launchChoices, playLaunch } from './playLaunch'
import {
  LuBookOpen,
  LuDices,
  LuSettings,
  LuCompass,
  LuFeather,
  LuUsers,
  LuTrash2,
  LuChevronRight,
  LuCheck,
  LuHistory,
  LuPlus,
} from 'react-icons/lu'
import { useTable, type Session, type Mode, type System } from './store'
import { goldBtn, ghostBtn, iconBtn } from '../../components/characters/characterStyles'
import { modes, uid } from './playHelpers'
import { exampleId, exampleModule, exampleSession } from './exampleAdventure'
import TableConfirmDialog, { type ConfirmOptions } from './TableConfirmDialog'
import TableArt from './TableArt'
import Setup from './PlaySetup'
import AutoPrep from './AutoPrep'
import Game from './PlayGame'
import DeskLaunch, { type DeskGrant } from './DeskLaunch'
import './play.css'
import './lobby.css'
const choices = [
  { key: 'solo', Icon: LuCompass, hint: '你来探索，AI 主持故事' },
  { key: 'assist', Icon: LuFeather, hint: '你来主持，AI 协助推进剧情' },
  { key: 'party', Icon: LuUsers, hint: '与有独立性格的伙伴同行' },
] as const
export default function Play() {
  const { modules, sessions, saveSession, deleteSession, saveModule, savedRevision, refreshSaved, syncBlocked } = useTable()
  const [params, setParams] = useSearchParams()
  const { hash, state: navigation } = useLocation()
  const fromCodex = navigation?.codex === true || params.get('handoff') === '1'
  const local = window.location.hostname === '127.0.0.1'
  const [desk, setDesk] = useState<DeskGrant>()
  const [mode, setMode] = useState<Mode>('solo')
  const [confirmOpts, setConfirmOpts] = useState<ConfirmOptions | null>(null)
  const [quick, setQuick] = useState(false)
  const [title, setTitle] = useState('')
  const [system, setSystem] = useState<System>('coc')
  const [id] = useState(uid)
  function showQuickStart() {
    setQuick(true)
    requestAnimationFrame(() => document.getElementById('lb-title')?.focus())
  }
  const hasExample = modules.some((x) => x.id === exampleId)
  const missingExamples = (['assist', 'party', 'solo'] as const).filter(
    (mode) => !sessions.some((x) => x.moduleId === exampleId && x.mode === mode && x.exampleLength)
  )
  function showExample() {
    if (!hasExample) saveModule(exampleModule)
    for (const mode of missingExamples) saveSession(exampleSession(mode))
    setQuick(false)
    setParams({ module: exampleId })
  }
  const s = sessions.find((x) => x.id === params.get('session'))
  useEffect(() => {
    if (desk && params.get('session') !== desk.branch && !hash.startsWith('#desk=')) setDesk(undefined)
  }, [desk, hash, params])
  const selected = params.get('module') ?? s?.moduleId
  const target = selected == null ? modules[0] : modules.find((x) => x.id === selected)
  const missingSession = params.has('session') && (!s || target?.id !== s.moduleId)
  const m = missingSession ? undefined : target
  useEffect(() => {
    // Consume the launch intent once. Reloading a saved roll must show recovery, not reopen consent.
    if (fromCodex && local && s?.mode === 'solo' && m)
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('handoff')
        return next
      }, { replace: true, state: null })
  }, [fromCodex, local, s?.mode, m, params, setParams])
  useEffect(() => {
    document.title = m ? `${m.title} · AI 带团 - ARKHAM` : 'AI 带团 - ARKHAM'
  }, [m])
  const creating = params.get('new') === '1'
  const saved = sessions.filter((x) => x.moduleId === m?.id)
  const draft = { id, title: title.trim(), system, entries: [] }
  function open(x: Session) {
    setParams({ module: x.moduleId, session: x.id }, { state: { codex: fromCodex } })
  }
  function start(x: Session) {
    if (!m && x.moduleId === draft.id) saveModule(draft)
    saveSession(x)
    setQuick(false)
    open(x)
  }
  const ticket = local && !params.size && /^#desk=([a-f0-9-]{36})$/.exec(hash)
  const paired = local && !params.size && navigation?.deskPair
  if (ticket || paired)
    return <DeskLaunch paired={!!paired} key={paired || (ticket && ticket[1])} ticket={paired || (ticket && ticket[1])} enter={(game, grant) => {
      setDesk(grant)
      setParams({ module: game.moduleId, session: game.id }, { replace: true })
    }} />
  const launch = !params.size && playLaunch(hash, modules, sessions)
  if (launch)
    return (
      <Navigate
        replace
        state={{ codex: true }}
        to={{ pathname: '/play', search: launch.toString() }}
      />
    )
  const requested = !params.size && launchChoices(hash, modules, sessions)
  if (requested)
    return (
      <div className="pt-root fade-in lobby">
        <div className="lb-wrap">
          <header className="lb-row">
            <h1>
              <LuDices />
              {requested.creating ? '选择模组' : '选择存档'}
            </h1>
            <Link to="/play" replace style={ghostBtn}>
              返回 AI 带团
            </Link>
          </header>
          {requested.candidates.length === 0 ? (
            <p role="alert">
              未找到「{requested.title}」对应的{requested.creating ? '模组' : '存档'}
              ，请核对名称和当前账号。
            </p>
          ) : (
            <div className="lb-saves" style={{ marginTop: 16 }}>
              {requested.candidates.map(({ module, session }) => (
                <div className="lb-row" key={session?.id ?? module.id}>
                  <button
                    className="lb-save"
                    onClick={() =>
                      setParams(
                        session
                          ? { module: module.id, session: session.id }
                          : { module: module.id, new: '1' },
                        { replace: true, state: { codex: true } }
                      )
                    }
                  >
                    <span className="save-story">
                      <strong>{session?.title ?? module.title}</strong>
                      <span title={session?.id ?? module.id}>
                        {session
                          ? [
                              module.title,
                              session.state.scene,
                              session.state.time,
                              session.state.actors.map((a) => a.name).join('、'),
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : module.system.toUpperCase()}{' '}
                        · {(session?.id ?? module.id).slice(-8)}
                      </span>
                    </span>
                    <LuChevronRight />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  const launchError = missingSession
    ? '未找到匹配的冒险存档，请核对当前账号和存档。'
    : selected != null && !m
      ? '未找到指定模组，请核对当前账号和模组。'
      : fromCodex && (!local || !m || (s && s.mode !== 'solo'))
        ? 'AI 主持仅支持本机桌面版的单人存档。'
        : ''
  if (launchError)
    return (
      <div className="pt-root fade-in lobby">
        <div className="lb-wrap">
          <p role="alert">{launchError}</p>
          <Link to="/play" replace style={ghostBtn}>
            返回 AI 带团
          </Link>
        </div>
      </div>
    )
  const remote = !local && !!s?.codexHost && s.mode === 'solo' && !s.hostCampaign &&
    !s.hostManual && !s.hostEnded && !m?.prepared
  if (s && m && m.id === s.moduleId)
    return (
      <Game
        key={s.id}
        m={m}
        s={s}
        save={saveSession}
        start={start}
        remote={remote}
        savedRevision={local || remote ? savedRevision : undefined}
        refreshSaved={local || remote ? refreshSaved : undefined}
        fromCodex={fromCodex}
        desk={desk?.branch === s.id ? desk : undefined}
        campaign={navigation?.hostCampaign}
        syncBlocked={syncBlocked}
      />
    )
  return (
    <div className="pt-root fade-in lobby">
      <div className="lb-wrap">
        <header className="lb-row">
          <h1>
            <LuDices size={20} />
            AI 带团
          </h1>
          <button
            style={ghostBtn}
            onClick={showExample}
            title={
              hasExample
                ? missingExamples.length
                  ? '创建缺少的示例存档，保留现有存档'
                  : '查看示例模组的冒险存档'
                : '添加一个示例模组和三份不同玩法的存档'
            }
          >
            <LuFeather size={15} />
            {!hasExample ? '创建示例档案' : missingExamples.length ? '补齐示例档案' : '示例档案'}
          </button>
          <Link style={ghostBtn} to="/prep">
            <LuBookOpen size={15} />
            备团
          </Link>
          <Link style={ghostBtn} to="/table-settings">
            <LuSettings size={15} />
            全局设置
          </Link>
        </header>
        <section className="lb-hero">
          <TableArt className="lb-art" />
          <div className="lb-lead">
            <span className="lb-eyebrow">
              {m ? (m.system === 'coc' ? 'COC · 7 版' : 'D&D · 5e') : 'COC 7 版　 /　 D&D 5e'}
            </span>
            <h2>{m ? m.title : '开启你的冒险'}</h2>
            {m ? (
              <div className="lb-row">
                <select
                  aria-label="模组"
                  value={m.id}
                  onChange={(e) => setParams({ module: e.target.value })}
                >
                  {modules.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.system === 'coc' ? 'COC' : 'D&D'} · {x.title}
                    </option>
                  ))}
                </select>
                <button
                  className={creating ? undefined : 'lb-primary'}
                  style={creating ? ghostBtn : undefined}
                  onClick={() =>
                    setParams(creating ? { module: m.id } : { module: m.id, new: '1' })
                  }
                >
                  {creating ? <LuHistory size={15} /> : <LuPlus size={15} />}
                  {creating ? '返回列表' : '新存档'}
                </button>
                {local && !m.prepared && <AutoPrep key={m.id} m={m} />}
              </div>
            ) : (
              <div className="lb-row">
                <button style={goldBtn} onClick={showQuickStart}>
                  <LuPlus size={16} />
                  快速开团
                </button>
                <Link style={ghostBtn} to="/prep">
                  <LuBookOpen size={15} />
                  创建模组
                </Link>
              </div>
            )}
          </div>
        </section>
        {m && !creating ? (
          <section className="lb-section fade-in">
            <h3>
              <LuHistory />
              继续冒险
            </h3>
            {!saved.length && <span style={{ color: 'var(--text-dim)' }}>暂无存档</span>}
            <div className="lb-saves">
              {saved.map((x) => (
                <div className="lb-row" key={x.id}>
                  <button className="lb-save" onClick={() => open(x)}>
                    <span className="save-story">
                      <strong>{x.title}</strong>
                      <span>
                        <LuMapPin />
                        {x.state.scene}
                        {x.state.time && (
                          <>
                            <LuClock />
                            {x.state.time}
                          </>
                        )}
                      </span>
                      <span>
                        <LuUsers />
                        {x.state.actors.map((a) => a.name).join('、') || '暂无角色'}
                      </span>
                      {x.parentId && (
                        <span>
                          <LuGitBranch />
                          {saved.find((parent) => parent.id === x.parentId)?.title ??
                            '原存档已移除'}{' '}
                          · 第 {x.branchAt} 条
                        </span>
                      )}
                    </span>
                    <span className="save-mode">{modes[x.mode]}</span>
                    <LuChevronRight />
                  </button>
                  <button
                    style={iconBtn}
                    aria-label={'删除存档 ' + x.title}
                    title="删除存档"
                    onClick={() =>
                      setConfirmOpts({
                        title: '删除存档',
                        message: `确定永久删除存档「${x.title}」吗？该操作无法撤销。`,
                        confirmLabel: '永久删除',
                        danger: true,
                        onConfirm: () => deleteSession(x.id),
                      })
                    }
                  >
                    <LuTrash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <div className="fade-in">
            <section className="lb-section">
              <h3>
                {m && <LuPlus aria-hidden="true" />}
                {m ? '新存档 · 选择玩法' : '选择玩法'}
              </h3>
              <div className="lb-choices">
                {choices
                  .filter(({ key }) => !fromCodex || key === 'solo')
                  .map(({ key, Icon, hint }) => (
                    <button
                      className="lb-choice"
                      key={key}
                      aria-pressed={mode === key}
                      onClick={() => {
                        setMode(key)
                        if (!m && !quick) showQuickStart()
                      }}
                    >
                      <span className="lb-emblem">
                        <Icon size={30} strokeWidth={1.35} />
                      </span>
                      <span>
                        <strong>{modes[key]}</strong>
                        <small>{hint}</small>
                      </span>
                      {mode === key && <LuCheck size={16} className="lb-check" />}
                    </button>
                  ))}
              </div>
            </section>
            {!m && quick && (
              <div className="lb-row lb-quick">
                <input
                  id="lb-title"
                  aria-label="模组名"
                  placeholder="新模组名称"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <select
                  aria-label="规则系统"
                  value={system}
                  onChange={(e) => setSystem(e.target.value as System)}
                >
                  <option value="coc">COC 7 版</option>
                  <option value="dnd">D&D 5e</option>
                </select>
              </div>
            )}
            {(m || quick) && (
              <Setup m={m ?? draft} key={m?.id ?? system} start={start} mode={mode} />
            )}
          </div>
        )}
      </div>
      <TableConfirmDialog options={confirmOpts} onClose={() => setConfirmOpts(null)} />
    </div>
  )
}
