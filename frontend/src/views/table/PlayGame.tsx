import ClueJournal from './ClueJournal'
import CheckResult, { readRoll } from './CheckResult'
import './journal.css'
import { ActorResult, ClueResult, StatStrip, StatusLines, Theory } from './records'
import { mediaUrl } from '../../api'
import DiceTray from './DiceTray'
import Floating from '../../components/Floating'
import TableArt from './TableArt'
import Board from './PlayBoard'
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import Link from '../../components/ResourceLink'
import {
  LuBookOpen,
  LuRefreshCw,
  LuHistory,
  LuCompass,
  LuNotebookPen,
  LuChevronLeft,
  LuSettings,
  LuSend,
  LuUserRound,
  LuPencil,
  LuScroll,
  LuStar,
  LuNetwork,
  LuMapPin,
  LuFeather,
  LuMessagesSquare,
  LuSearch,
  LuUsers,
  LuPanelLeft,
  LuPanelRight,
} from 'react-icons/lu'
import { goldBtn } from '../../components/characters/characterStyles'
import { act, type Actor, type Module, type Session, type Turn } from './store'
import { changes, fork, roll, modes } from './playHelpers'
import SheetPicker from './SheetPicker'
import TeamCard from './TeamCard'
import { characters } from '../../api'
import { cocChecks, compatible, mergeSheet, type Card } from './sheet'
import { fromSheet } from './playHelpers'

type Props = { m: Module; s: Session; save: (s: Session) => void; start: (s: Session) => void }
export default function Game({ m, s: original, save, start }: Props) {
  const [choice, setChoice] = useState('')
  const [cards, setCards] = useState<Record<string, Card>>({})
  const [syncingCards, setSyncingCards] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [toast, setToast] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const ids = JSON.stringify([
    ...new Set(original.state.actors.flatMap((a) => (a.link ? [a.link.id] : []))),
  ])
  useEffect(() => {
    let generation = 0
    async function refresh() {
      const n = ++generation
      const keys: string[] = JSON.parse(ids)
      setSyncingCards(true)
      const results = await Promise.all(keys.map((id) => characters.get(id).catch(() => null)))
      if (n !== generation) return
      setCards(Object.fromEntries(results.flatMap((c) => (c ? [[c.id, c]] : []))))
      setSyncError(
        results.includes(null)
          ? '部分角色卡无法读取，已保留存档数据。请在队伍中重新选择角色卡。'
          : ''
      )
      setSyncingCards(false)
    }
    if (ids === '[]') {
      setSyncError('')
      setSyncingCards(false)
      return
    }
    void refresh()
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      generation++
      window.removeEventListener('focus', onFocus)
    }
  }, [ids])
  useEffect(() => () => abortRef.current?.abort(), [])
  useEffect(() => {
    document.title = `${original.title} · ${m.title} - Grimoire`
  }, [original.title, m.title])
  const s = {
    ...original,
    state: {
      ...original.state,
      actors: original.state.actors.map((a) =>
        a.link && cards[a.link.id] ? mergeSheet(a, fromSheet(m.system, cards[a.link.id])) : a
      ),
    },
  }
  const [retry, setRetry] = useState({ index: -1, text: '' })
  const [showTeam, setShowTeam] = useState(true)
  const [showInfo, setShowInfo] = useState(true)
  const [chat, setChat] = useState(false)
  const [pane, showPane] = useState('')
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  function setPane(next: string) {
    window.clearTimeout(closeTimer.current)
    if (!next && window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      setClosing(true)
      closeTimer.current = window.setTimeout(() => {
        showPane('')
        setClosing(false)
      }, 160)
    } else {
      setClosing(false)
      showPane(next)
    }
  }
  const [term, setTerm] = useState('')
  const [input, setInput] = useState('')
  const [channel, setChannel] = useState('行动')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState<Actor>()
  const [stars, setStars] = useState(false)
  const draft = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const field = draft.current
    if (!field || globalThis.CSS?.supports?.('field-sizing', 'content')) return
    const fit = () => {
      field.style.height = 'auto'
      field.style.height = field.scrollHeight + 'px'
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [input])

  const log = useRef<HTMLDivElement>(null)
  const { state, turns } = s
  const me = state.actors[0]
  const known = state.known.filter((e) => !e.secret)
  const entries =
    s.mode === 'assist'
      ? [...new Map([...m.entries, ...state.known].map((e) => [e.id, e])).values()]
      : known
  const names = [...new Set(entries.map((e) => e.name).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  )
  const re = names.length
    ? new RegExp(
        '(' + names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')',
        'g'
      )
    : null
  useEffect(() => {
    if (log.current && turns.length !== s.exampleLength)
      log.current.scrollTop = log.current.scrollHeight
  }, [turns.length, busy, s.exampleLength])
  const locatingClue = term && entries.some((e) => e.name === term)
  const match = (str: string) => str.toLowerCase().includes(term.toLowerCase())
  function search(name = '') {
    setTerm(name)
    setStars(false)
    setPane('查询')
  }
  useEffect(() => {
    function find(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !e.altKey) {
        e.preventDefault()
        setPane('查询')
      }
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [])
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (pane) {
      if (!opener.current && document.activeElement instanceof HTMLElement)
        opener.current = document.activeElement
      const panel = document.querySelector<HTMLElement>('.pt-panel')
      const focus =
        pane === '查询' ? panel?.querySelector<HTMLInputElement>('input[aria-label="搜索"]') : panel
      focus?.focus({ preventScroll: true })
    } else {
      opener.current?.focus({ preventScroll: true })
      opener.current = null
    }
  }, [pane])
  function renderText(text: string) {
    return re
      ? text.split(re).map((v, j) =>
          j % 2 ? (
            <button className="pt-entity" key={j} onClick={() => search(v)}>
              {v}
            </button>
          ) : (
            v
          )
        )
      : text
  }
  function jump(i: number) {
    setPane('')
    requestAnimationFrame(() =>
      document.getElementById('pt-turn-' + i)?.scrollIntoView({ block: 'center' })
    )
  }
  async function respond(base: Session, own: Turn, commit: Props['save']) {
    const peer = base.state.actors.slice(1).find((a) => a.id === own.privateTo)
    const query = own.privateTo === 'player'
    if (own.privateTo && !peer && !query) throw Error('找不到私聊队友')
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const reply = await act(
      m,
      base,
      own.text,
      peer ? 'companion' : query ? 'query' : 'play',
      peer?.id,
      cards,
      controller.signal
    )
    const next =
      query || peer
        ? base.state
        : {
            ...reply.state,
            actors: reply.state.actors.map((a) => ({
              ...a,
              link: base.state.actors.find((x) => x.id === a.id)?.link,
            })),
          }
    const delta = changes(base.state, next)
    const added: Turn[] = reply.turns.map((t) => ({
      ...t,
      privateTo: own.privateTo || t.privateTo,
    }))
    const witnesses = added.find((t) => t.witnesses)?.witnesses
    if (delta.length) added.push({ role: 'system', text: delta.join('\n'), witnesses })
    commit({ ...base, state: next, turns: [...base.turns, { ...own, witnesses }, ...added] })
  }
  async function regenerate(i: number, text: string) {
    const t = turns[i]
    if (busy || !text.trim() || !t?.before || t.role !== 'user') return
    setError('')
    setBusy(true)
    try {
      await respond(fork(s, i, t.before), { ...t, text, favorite: false }, start)
      setToast('已创建新分支存档并切换')
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') {
        setToast('已取消本次回应')
      } else {
        setError(e instanceof Error ? e.message : '请求失败，请重试')
      }
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }
  async function send(text: string) {
    if (!text.trim() || busy || syncingCards) return
    setError('')
    const peer = state.actors.slice(1).find((a) => a.id === channel)
    const query = channel === '询问'
    const note = channel === '笔记'
    const dice = text.startsWith('/r ')
    const own: Turn = {
      role: 'user',
      text,
      speaker: me?.name || '调查员',
      before: state,
      privateTo: peer?.id || (note || query ? 'player' : undefined),
    }
    try {
      if (note || dice) {
        save({
          ...s,
          turns: [
            ...turns,
            {
              ...own,
              note,
              speaker: note ? '私人笔记' : '掷骰',
              role: 'system',
              text: note ? text : roll(text.replace(/^\/r /, '')),
            },
          ],
        })
      } else {
        setBusy(true)
        if (channel === '对话') own.text = '「' + text + '」'
        await respond(s, own, save)
      }
      setInput('')
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') {
        setToast('已取消本次回应')
      } else {
        setError(e instanceof Error ? e.message : '请求失败，请重试')
      }
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }
  const team = (
    <div className="pt-stack">
      {state.actors.map((actor) => (
        <TeamCard
          key={actor.id}
          actor={actor}
          card={actor.link && cards[actor.link.id]}
          busy={busy}
          onEdit={() => {
            setEdit(actor)
            setChoice(actor.link?.id ?? '')
            setPane('更换角色卡')
          }}
          onSearch={search}
        />
      ))}
    </div>
  )
  const journal = s.investigation ?? {}
  const clues = (
    <ClueJournal
      busy={busy}
      entries={entries}
      state={state}
      pins={journal.pins ?? []}
      pin={(pins) => save({ ...s, investigation: { ...journal, pins } })}
      board={() => setPane('线索关联')}
      search={search}
    />
  )
  return (
    <div
      className="pt-root pt-game fade-in"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setPane('')
      }}
    >
      <header className="pt-row">
        <Link to={'/play?module=' + m.id}>
          <LuChevronLeft />
          存档
        </Link>
        <strong>
          <LuMapPin />
          {state.scene} {state.time}
        </strong>
        <div className="pt-row" style={{ marginLeft: 'auto' }}>
          <button
            className="pt-desktop"
            aria-label="队伍侧栏"
            title="队伍侧栏"
            aria-pressed={showTeam}
            onClick={() => setShowTeam(!showTeam)}
          >
            <LuPanelLeft />
          </button>
          <button
            className="pt-desktop"
            aria-label="线索侧栏"
            title="线索侧栏"
            aria-pressed={showInfo}
            onClick={() => setShowInfo(!showInfo)}
          >
            <LuPanelRight />
          </button>
          <button
            aria-pressed={chat}
            title={
              chat ? '当前为气泡视图，点击切换为小说视图' : '当前为小说视图，点击切换为气泡视图'
            }
            onClick={() => setChat(!chat)}
          >
            {chat ? <LuMessagesSquare /> : <LuBookOpen />}
            {chat ? '气泡视图' : '小说视图'}
          </button>
          <Link to={'/table-settings?module=' + m.id} title="主持设置" aria-label="主持设置">
            <LuSettings />
          </Link>
        </div>
      </header>
      {me && (
        <button
          className="pt-mobile record-mobile"
          aria-pressed={pane === '队伍'}
          onClick={() => setPane('队伍')}
        >
          <span>{me.name}</span>
          <StatStrip stats={Object.entries(me.stats).slice(0, 4)} />
        </button>
      )}
      <div className="pt-body">
        {showTeam && <aside className="pt-team">{team}</aside>}
        <div ref={log} className="pt-log">
          <div className="pt-stack">
            <div className="pt-chapter">
              {!turns.length && <TableArt className="pt-book" />}
              <h2>{m.title}</h2>
              {modes[s.mode]} · {s.title}
            </div>
            {turns.every((t) => t.role === 'system' && t.speaker === '掷骰') && (
              <button
                disabled={busy}
                onClick={() => {
                  setChannel('行动')
                  setInput(
                    s.mode === 'assist'
                      ? '整理开场要点和需要留意的线索。'
                      : '请开始冒险，描述我所在的场景。'
                  )
                }}
              >
                <LuFeather />
                准备开场
              </button>
            )}
            {turns.map((t, i) => {
              const result = t.role === 'system' && !t.note ? readRoll(t.text) : undefined
              const isCompanion =
                t.role === 'assistant' &&
                !!t.speaker &&
                state.actors.slice(1).some((a) => a.name === t.speaker)
              return (
                <article
                  key={i}
                  id={'pt-turn-' + i}
                  className={
                    (chat || t.role === 'system' ? 'pt-card ' : '') +
                    t.role +
                    (isCompanion ? ' companion' : '') +
                    (result ? ' rolled' : t.note ? ' journal-note' : '')
                  }
                >
                  <div className="pt-row">
                    <b>
                      {result ? null : t.note ? (
                        <LuNotebookPen />
                      ) : t.role === 'user' || isCompanion ? (
                        <LuUserRound />
                      ) : (
                        <LuScroll />
                      )}
                      {t.privateTo ? '私密 · ' : ''}
                      {t.speaker ||
                        (t.role === 'system' ? (result ? '检定' : '系统记录') : '') ||
                        (s.mode === 'assist' ? '助手' : m.system === 'coc' ? '守秘人' : '地下城主')}
                    </b>
                    <button
                      disabled={busy}
                      aria-label="收藏"
                      aria-pressed={!!t.favorite}
                      onClick={() =>
                        save({
                          ...s,
                          turns: turns.map((x, j) =>
                            j === i ? { ...x, favorite: !x.favorite } : x
                          ),
                        })
                      }
                    >
                      <LuStar size={14} fill={t.favorite ? 'currentColor' : 'none'} />
                    </button>
                    {t.before && t.role === 'user' && (
                      <>
                        <button
                          aria-label="重新生成分支"
                          title="重新生成分支，保留原存档"
                          disabled={busy}

                          onClick={() => void regenerate(i, t.text)}
                        >
                          <LuRefreshCw size={14} aria-hidden="true" />
                        </button>
                        <button
                          aria-label="编辑重试"
                          title="编辑重试，在新分支发送修改后的行动"
                          disabled={busy}
                          onClick={() => {
                            setRetry({ index: i, text: t.text })
                            setPane('编辑行动')
                          }}
                        >
                          <LuPencil size={14} aria-hidden="true" />
                        </button>
                      </>
                    )}
                    {t.before && (
                      <button
                        aria-label="回溯分支"
                        title="回溯分支，从此处之前创建新存档，保留原进度"
                        disabled={busy}

                        onClick={() => {
                          start(fork(s, i, t.before!))
                          setToast('已回溯并创建新分支存档')
                        }}
                      >
                        <LuHistory size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>
                    {result ? (
                      <CheckResult roll={result} />
                    ) : t.note && t.speaker === '玩家推测' ? (
                      <Theory text={t.text} entries={entries} render={renderText} />
                    ) : t.role === 'system' && !t.speaker && !t.note ? (
                      <StatusLines text={t.text} render={renderText} />
                    ) : (
                      renderText(t.text)
                    )}
                  </div>
                </article>
              )
            })}
            {m.assets
              ?.filter(
                (a) =>
                  a.public &&
                  a.entryId &&
                  m.entries.some(
                    (e) =>
                      e.id === a.entryId &&
                      e.name &&
                      (state.scene.includes(e.name) || turns.at(-1)?.text.includes(e.name))
                  )
              )
              .map((a) => (
                <img
                  key={a.id}
                  style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain' }}
                  src={mediaUrl('/maps/' + encodeURIComponent(a.id) + '/file')}
                  alt={a.title}
                />
              ))}
            <Floating
              text={busy ? '正在回应…' : error || toast}
              busy={!!busy}
              error={!!error}
              cancel={busy ? () => abortRef.current?.abort() : undefined}
              onDismiss={() => {
                setError('')
                setToast('')
              }}
            />
          </div>
        </div>
        {showInfo && <aside>{clues}</aside>}
        {pane && (
          <>
            <div
              className={'pt-scrim' + (closing ? ' is-closing' : '')}
              aria-hidden="true"
              onClick={() => setPane('')}
            />
            <section
              className={
                'pt-panel pt-stack' +
                (pane === '线索关联' ? ' pt-board' : '') +
                (closing ? ' is-closing' : '')
              }
              inert={closing}
              tabIndex={-1}
              aria-label={pane}
              key={pane}
            >
              <div className="pt-row">
                <h3>
                  {pane === '线索关联' ? (
                    <>
                      <LuNetwork />
                      推理板
                    </>
                  ) : (
                    pane
                  )}
                </h3>
                <button style={{ marginLeft: 'auto' }} onClick={() => setPane('')}>
                  关闭
                </button>
              </div>
              {pane === '线索关联' ? (
                <Board
                  entries={known}
                  data={journal}
                  turns={turns}
                  busy={busy}
                  jump={jump}
                  commit={(investigation, t) =>
                    save({
                      ...s,
                      investigation,
                      turns: t ? [...turns, { ...t, before: state }] : turns,
                    })
                  }
                />
              ) : pane === '编辑行动' ? (
                <>
                  <textarea
                    aria-label="修改内容"
                    maxLength={8000}
                    rows={6}
                    value={retry.text}
                    onChange={(e) => setRetry({ ...retry, text: e.target.value })}
                  />
                  <button
                    disabled={busy || !retry.text.trim()}
                    onClick={() => void regenerate(retry.index, retry.text)}
                  >
                    保留原存档，在新分支重试
                  </button>
                </>
              ) : pane === '队伍' ? (
                team
              ) : pane === '线索' ? (
                clues
              ) : pane === '更换角色卡' && edit ? (
                <>
                  <SheetPicker
                    value={choice}
                    system={m.system}
                    change={setChoice}
                    disabled={busy}
                    exclude={state.actors.flatMap((a) =>
                      a.id !== edit.id && a.link ? [a.link.id] : []
                    )}
                  />
                  <button
                    disabled={busy || !choice || choice === edit.link?.id}
                    onClick={() => {
                      void (async () => {
                        setBusy(true)
                        setError('')
                        try {
                          const card = await characters.get(choice)
                          if (card.schema_missing || !compatible(m.system, card.schema_ref))
                            throw Error()
                          const replacement = { ...fromSheet(m.system, card), id: edit.id }
                          const next = {
                            ...state,
                            actors: state.actors.map((x) => (x.id === edit.id ? replacement : x)),
                          }
                          save({
                            ...s,
                            state: next,
                            turns: [
                              ...turns,
                              {
                                role: 'system',
                                text: [
                                  edit.name + ' → ' + replacement.name,
                                  ...changes(state, next),
                                ].join('\n'),
                                before: state,
                              },
                            ],
                          })
                          setPane('')
                        } catch {
                          setError('无法读取角色卡，请重新选择')
                        } finally {
                          setBusy(false)
                        }
                      })()
                    }}
                  >
                    更换并重置本局角色状态
                  </button>
                </>
              ) : (
                <>
                  <input
                    aria-label="搜索"
                    placeholder="人物、线索、背包、历史…"
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                  />
                  <button aria-pressed={stars} onClick={() => setStars(!stars)}>
                    仅收藏
                  </button>
                  {!stars &&
                    state.actors.map((a) => <ActorResult actor={a} key={a.id} match={match} />)}
                  {!stars &&
                    entries
                      .filter((e) => match(e.name + e.kind + e.text))
                      .map((e, i) => <ClueResult key={i} entry={e} state={state} />)}
                  {turns.map(
                    (t, i) =>
                      (!stars || t.favorite) &&
                      match((t.speaker || '') + t.text) && (
                        <button
                          className="pt-locate"
                          key={i}
                          title={locatingClue ? `第 ${i + 1} 条` : undefined}
                          onClick={() => jump(i)}
                        >
                          <LuMapPin aria-hidden="true" />
                          {locatingClue ? (
                            <span>定位线索出现位置</span>
                          ) : (
                            <>
                              <span>定位原文 · 第 {i + 1} 条</span>
                              <span>
                                {t.speaker && t.speaker + ' · '}
                                {t.text.slice(0, 120)}
                              </span>
                            </>
                          )}
                        </button>
                      )
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
      <footer className="pt-stack">
        {syncError && <div role="alert">{syncError}</div>}

        <div className="pt-row">
          <button
            className={showTeam ? 'pt-mobile' : undefined}
            aria-pressed={pane === '队伍'}
            onClick={() => setPane(pane === '队伍' ? '' : '队伍')}
          >
            <LuUsers />
            队伍
          </button>
          <button
            className={showInfo ? 'pt-mobile' : undefined}
            aria-pressed={pane === '线索'}
            onClick={() => setPane(pane === '线索' ? '' : '线索')}
          >
            <LuCompass />
            线索
          </button>
          <button
            title="查询 (Ctrl + K)"
            aria-pressed={pane === '查询'}
            onClick={() => (pane === '查询' ? setPane('') : search())}
          >
            <LuSearch />
            查询
          </button>
          <DiceTray
            key={s.id}
            checks={m.system === 'coc' ? cocChecks(me, me.link && cards[me.link.id]) : []}
            system={m.system}
            busy={busy}
            onOpen={() => setPane('')}
            record={(text) =>
              save({
                ...s,
                turns: [...turns, { role: 'system', speaker: '掷骰', text, before: state }],
              })
            }
          />
        </div>
        <form
          className="pt-row"
          onSubmit={(e) => {
            e.preventDefault()
            void send(input)
          }}
        >
          <select
            disabled={busy}
            aria-label="交互方式"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
          >
            {['行动', '对话', '询问', '笔记'].map((k) => (
              <option key={k}>{k}</option>
            ))}
            {state.actors.slice(1).map((a) => (
              <option value={a.id} key={a.id}>
                @{a.name}
              </option>
            ))}
          </select>
          <div className="pt-row pt-composer">
            <textarea
              aria-label="输入"
              ref={draft}
              rows={1}
              maxLength={8000}
              disabled={busy}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                channel === '询问'
                  ? '场外询问，不推进剧情'
                  : channel === '笔记'
                    ? '私人笔记'
                    : '输入内容…'
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void send(input)
                }
              }}
            />
            <button style={goldBtn} disabled={busy || syncingCards || !input.trim()}>
              <LuSend />
              {syncingCards ? '同步角色卡…' : '发送'}
            </button>
          </div>
        </form>
      </footer>
    </div>
  )
}
