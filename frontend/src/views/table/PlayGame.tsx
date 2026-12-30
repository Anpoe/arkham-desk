import WorldDesk from './WorldDesk'
import ClueJournal from './ClueJournal'
import CheckResult, { readRoll } from './CheckResult'
import './journal.css'
import { backpack, type PropAction } from './tableProps'
import {usePropArtwork} from './usePropArt'
import PropEffect, {type Cue} from './PropEffect'
import PropCard, {propImage} from './PropCard'
import { ActorResult, ClueResult, StatStrip, StatusLines, Theory } from './records'
import api from '../../api/client'
import HostConnection from './HostConnection'
import { companionDisplay, conversationRows, teamCardActors } from './companionDisplay'
import { listenForHostChanges, watchTable } from './hostSignal'
import { mediaUrl } from '../../api'
import { useSoundboard } from '../../context/SoundboardContext'
import DiceTray from './DiceTray'
import ExplorationMap from './ExplorationMap'
import { teamName, hostPhase, manualTurn, useCodexHost } from './useCodexHost'
import './scenePlans.css'
import LiveDeployment from './LiveDeployment'
import { useHostMedia, visibleArt } from './useHostMedia'
import TableConfirmDialog from './TableConfirmDialog'
import { usePlayDraft } from './playDrafts'
import Floating from '../../components/Floating'
import TableArt from './TableArt'
import Board from './PlayBoard'
import { useMemo, useState, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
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
  LuVolume2,
  LuVolumeX,
} from 'react-icons/lu'
import { goldBtn } from '../../components/characters/characterStyles'
import { teamInitiative, act, type Actor, type Module, type Session, type Turn } from './store'
import { changes, fork, roll, modes } from './playHelpers'
import SheetPicker from './SheetPicker'
import TeamSection from "./TeamSection"
import TeamCard from './TeamCard'
import { characters } from '../../api'
import { cocChecks, compatible, mergeSheet, type Card } from './sheet'
import { fromSheet } from './playHelpers'

type Props = {
  m: Module
  s: Session
  save: (s: Session, display?: 'confirmed') => void
  start: (s: Session) => void
  refreshSaved?: (revision: number) => Promise<void>
  savedRevision?: () => Promise<number>
  remote?: boolean
  fromCodex?: boolean
  desk?: import('./DeskLaunch').DeskGrant
  campaign?: Session['hostCampaign']
  syncBlocked?: boolean
}
export default function Game({ m, s: original, save, start, savedRevision, refreshSaved, remote = false, fromCodex, desk, campaign, syncBlocked }: Props) {
  const requestedCampaign = useRef(campaign)
  const binding = original.hostCampaign ?? requestedCampaign.current
  const managed = !!refreshSaved && !!savedRevision && !binding && !m.prepared && original.mode === 'solo'
  const host = useCodexHost(original.id, save, savedRevision, binding, managed, remote)
  const { setLauncherHost } = useSoundboard()
  const [mcp, setMcp] = useState(false)
  const [choice, setChoice] = useState('')
  const [cards, setCards] = useState<Record<string, Card>>({})
  const [syncingCards, setSyncingCards] = useState(false)
  const [cardRetry, setCardRetry] = useState(0)
  const [syncError, setSyncError] = useState('')
  const launch = useRef(fromCodex || !!desk)
  const startDesk = useEffectEvent(() => {
    if (!desk || host.active || (original.hostPending && original.hostPending !== desk.pending)) return
    if (original.turns.length) {
      void hostTurn(undefined, { pair: desk.pair })
      return
    }
    void hostTurn({
      role: 'user', speaker: '玩家', hostKind: 'action', before: s.state,
      text: desk.opening || '请开始冒险，描述我所在的场景。',
    }, { pair: desk.pair })
  })
  const [requestedHost, setRequestedHost] = useState(!!fromCodex)
  const prompt = host.setConfirm
  const inspect = useEffectEvent(host.inspect)
  const { setRecovery } = host
  const pending = original.hostPending
  useEffect(() => {
    if (!host.confirm || (!pending && !binding) || host.active || host.takeover) return
    const controller = new AbortController()
    void inspect(pending, controller.signal).catch(() => {
      if (!controller.signal.aborted) setRecovery('failed')
    })
    return () => controller.abort()
  }, [host.confirm, pending, binding, host.active, host.takeover, setRecovery])
  const recovery = (pending || binding) && !host.active && !host.takeover ? host.recovery || 'checking' : ''
  const conflict = !host.active && original.hostCampaign && host.reviewed &&
    original.hostCampaign.revision !== host.reviewed.revision && (host.takeover || (host.recovery && host.recovery !== 'failed'))
  const recoveryMessage: Record<string, string> = {
    checking: '正在核对上次行动…',
    saved: '行动已保存，尚未交给主持。继续将发送原行动。',
    waiting: '另一窗口的主持正在回应。可以取消并等待，或继续申请接管。',
    uncertain: '未找到完整回应。重试可能再次消耗额度，已保存的骰点会保留。',
    ready: '已有完整回应。只恢复这条回应，不重新请求模型。',
    failed: '无法核对进度，请取消后刷新存档重试。',
  }
  const missingModule = !m.prepared && !m.entries.some((entry) => entry.name || entry.text)
  useEffect(() => {
    if (!launch.current || syncingCards || syncError || missingModule || syncBlocked) return
    if (original.state.actors.some((a) => a.link && !cards[a.link.id])) return
    launch.current = false
    if (savedRevision && original.mode === 'solo') {
      if (desk) startDesk()
      else prompt(true)
    }
  }, [cards, desk, missingModule, original, prompt, savedRevision, syncError, syncingCards, syncBlocked])
  const [toast, setToast] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const ids = JSON.stringify([
    ...new Set(original.state.actors.flatMap((a) => (a.link ? [a.link.id] : []))),
  ])
  useEffect(() => {
    let generation = 0
    let retries = 0
    let retryTimer: number | undefined
    async function refresh() {
      window.clearTimeout(retryTimer)
      const n = ++generation
      const keys: string[] = JSON.parse(ids)
      setSyncingCards(true)
      const results = await Promise.all(keys.map((id) => characters.get(id).catch(() => null)))
      if (n !== generation) return
      setCards(Object.fromEntries(results.flatMap((c) => (c ? [[c.id, c]] : []))))
      setSyncError(
        results.includes(null)
          ? '角色卡暂时无法读取，已保留存档。'
          : ''
      )
      if (results.includes(null) && retries < 4) {
        retryTimer = window.setTimeout(() => void refresh(), 1500 * 2 ** retries++)
      } else if (!results.includes(null)) retries = 0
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
      window.clearTimeout(retryTimer)
      window.removeEventListener('focus', onFocus)
    }
  }, [ids, cardRetry])
  useEffect(() => () => abortRef.current?.abort(), [])
  useEffect(() => {
    document.title = `${original.title} · ${m.title} - ARKHAM`
  }, [original.title, m.title])
  const s = {
    ...original,
    teamOptions: {initiative:teamInitiative(m), ...original.teamOptions},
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
  const { input, setInput, channel, setChannel, sent } = usePlayDraft(s.id, desk?.draft)
  const manual = !!s.hostManual && !host.active
  const controls = manual
    ? ['主持', '更正场景',
        ...(s.turns.some(t => t.hostKind === 'roll' && !t.privateTo && !t.note) ? ['更正裁定'] : []),
        ...['HP', 'MP', 'SAN', '幸运']
        .filter((k) => Number.isInteger(s.state.actors[0]?.stats[k])).map((k) => '更正 ' + k)]
    : []
  const standIns=host.active?s.state.actors.slice(1).filter(a=>a.paused && !a.away && !a.location):[]
  const standIn=standIns.find(a=>channel==='stand:'+a.id)
  const channels = ['行动', '对话', ...(manual ? controls : ['询问']), '笔记']
  const recipient = s.state.actors.slice(1).find(a => a.id===channel || 'mention:'+a.id===channel)
  const missingPeer =
    !standIn && !channels.includes(channel) &&
    !s.state.actors.slice(1).some((a) => !a.away && !a.paused && (a.id === channel || (host.active && 'mention:'+a.id === channel)))
  const [working, setBusy] = useState(false)
  const [link, setLink] = useState<import('./useCodexHost').HostBinding['status']>()
  const [switching, setSwitching] = useState(false)
  const [checkedAt, setCheckedAt] = useState(0)
  const polling = useRef(false)
  const busy = working || (link === 'busy' && !!s.hostPending)
  const monitor = managed && !manual && !!(original.codexHost || host.active) && !original.hostEnded
  async function checkBinding(resume = false) {
    if (!monitor || polling.current || working || abortRef.current || launch.current || syncBlocked ||
        syncingCards || syncError || missingModule || !savedRevision || !refreshSaved || host.confirm) return
    polling.current = true
    try {
      const revision = await savedRevision()
      if (abortRef.current) return
      const result = await host.attach(revision, resume)
      if (!result || abortRef.current) return
      if (result.status === 'sync' && result.revision !== undefined) {
        host.setUncertain(true)
        await refreshSaved(result.revision)
        return
      }
      setCheckedAt(Date.now())
      setLink(result.status)
      if (result.status === 'replay' && s.hostPending) {
        // The server leases delivery to one tab. Only read the existing answer.
        await hostTurn(undefined, { replayOnly: true })
      }
    } catch (e) {
      if (abortRef.current || (e instanceof DOMException && e.name === 'SaveBlocked')) return
      host.setUncertain(true)
      if (resume) setError(remote && e instanceof TypeError ? '连接不到电脑，请检查网络和 ARKHAM 服务。'
        : e instanceof Error ? e.message : '无法恢复连接，请稍后重试。')
    } finally {
      polling.current = false
    }
  }
  const pollBinding = useEffectEvent(() => checkBinding())
  useEffect(() => {
    if (!monitor) return
    return watchTable(original.id, () => { if (!document.hidden) void pollBinding() })
  }, [monitor, original.id])
  useEffect(() => {
    if (!monitor) return
    const check = () => { if (!document.hidden) void pollBinding() }
    const timer = window.setInterval(check, original.hostPending ? 1500 : 5000)
    const first = window.setTimeout(check, 0)
    const unsubscribe = listenForHostChanges(check)
    window.addEventListener('online', check)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      unsubscribe?.()
      window.clearTimeout(first)
      window.clearInterval(timer)
      window.removeEventListener('online', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [monitor, original.hostPending, syncingCards, working, syncBlocked, host.confirm])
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
  const displayTurns = useMemo(() => companionDisplay(original.turns, original.state.actors), [original.turns, original.state.actors])
  const conversation = useMemo(() => conversationRows(displayTurns).filter(({turn}) =>
    !(turn.note && turn.role === 'system' && turn.speaker === '世界记录' && turn.text === '主持更新世界记录')
  ), [displayTurns])
  const [opened,openProp] = useState<{branch:string;id:string;version:string}>()
  const props = Array.isArray(state.props) ? state.props.filter(p=>p?.template==='item-v1' && typeof p.id==='string' && typeof p.name==='string' && typeof p.description==='string') : []
  const [effect,playEffect]=useState<{event:string;scene:string;branch:string;cue:Cue}>()
  const [folded,fold]=useState(false)
  const pinned=props.filter(p=>p.panel?.mode==='pinned')
  const propById = new Map(props.map(p=>[p.id,p]))
  const selected = opened?.branch===s.id ? propById.get(opened.id) : undefined
  const generatedArt=usePropArtwork(m.id,s.id,props,state.scene,!remote&&host.active&&!busy&&!syncBlocked&&!s.hostPending,selected)
  function inspectProp(id:string) {
    const row=propById.get(id)
    if(row) openProp({branch:s.id,id,version:row.version??row.origin})
  }
  const media = useHostMedia(m, state, host.active, setToast)
  const pendingBoard = host.board && host.board.event === s.hostPending ? host.board : undefined
  const board = pendingBoard ? pendingBoard.value : state.deployment
  const deployment = board && board.scene === state.scene && (
    visibleArt(m,state).some(a=>a.kind==='map' && a.id===board.image) ||
    (m.scenePlans?.some(p=>p.ready && p.publicMap==='map:'+board.image && p.media.includes(p.publicMap)) &&
      [...(m.resources??[]),...(m.assets??[])].some(a=>a.kind==='map' && a.id===board.image))
  ) ? board : undefined
  const art = host.active || s.codexHost || manual
    ? visibleArt(m, state).filter(a => media.image === undefined || a.id === media.image)
    : m.assets?.filter((a) => a.public && a.entryId && m.entries.some((e) =>
        e.id === a.entryId && e.name && (state.scene.includes(e.name) || turns.at(-1)?.text.includes(e.name))))
  const paused = !manual && !host.active && (desk || requestedHost || s.codexHost || s.hostCheck || m.prepared)
  const paired = remote || (host.active ? host.provider !== 'local' : !!desk || host.provider !== 'local')
  const linkStatus = syncBlocked ? '等待存档同步' : syncingCards ? '正在同步角色' :
    remote && host.uncertain ? '连接待核实' :
    remote && !host.active && link === 'paused' ? '电脑已暂停' :
    remote && !host.active && (link === 'unbound' || link === 'authorize' || link === 'occupied') ? '请在电脑连接' :
    host.uncertain ? '连接待核实' : !host.active && busy ? '连接中…' :
    !host.active && link === 'paused' ? '已暂停' : !host.active && link === 'pair' ? '需重新配对' :
    !host.active && link === 'occupied' ? '其他会话主持中' : !host.active && link === 'changed' ? '需重新授权' :
    !host.active && link === 'unavailable' ? '未找到 Codex CLI' :
    monitor && !checkedAt && !host.active ? '检查连接中…' :
    !host.active ? '未连接' : busy ? '正在回应…' : s.hostPending ? '行动待处理' : '已连接'
  const me = state.actors[0]
  const viewKey=JSON.stringify([me?.id, selected?.id, selected?.version??selected?.origin])
  function actOnProp(kind:PropAction['kind'],value:string) {
    if(!selected || !opened || busy || s.hostCheck || s.hostPending || syncBlocked || selected.owner!==me?.id || opened.version!==(selected.version??selected.origin)) return
    const propAction={id:selected.id,owner:me.id,branch:s.id,version:opened.version,kind,value}
    const verb={buy:'核对购买 ',listen:'收听 ',extract:'摘录 ',unlock:'尝试开锁 ',inspect:'',describe:'',turn:'',open:'',wind:''}[kind]
    const text='【'+selected.name+' · '+selected.description+'】'+verb+value
    if(host.active) {
      if(pane) setPane('')
      void hostTurn({role:'user',speaker:me.name,text,before:state,hostKind:'action',propAction})
    } else {setChannel('行动');setInput(text);setPane('')}
  }
  function propLinks(ids?:string[]) {
    if(!Array.isArray(ids)||!ids.length) return null
    return <div className="prop-links">{ids.map(id=>{
      const item=propById.get(id)
      if(!item)return null
      const src=propImage(item,m,state)
      return <button key={id} className="pt-entity" onClick={()=>inspectProp(id)}>
        {src && <img alt="" src={src} loading="lazy" onError={e=>{e.currentTarget.hidden=true}}/>}
        {item.name} · {item.description}
      </button>
    })}</div>
  }
  const resumeInfo = [
    state.scene,
    me?.name,
    ...['HP', 'MP', 'SAN', '幸运'].flatMap(k => me?.stats[k] == null ? [] : [k + ' ' + me.stats[k]]),
    s.hostCheck ? '待检定 · ' + s.hostCheck.skill : state.goals?.[0]?.slice(0, 48),
  ].filter(Boolean).join(' · ')
  const roller = state.actors.find(a => a.id === s.hostCheck?.actorId)
  const d20 = s.hostCheck
  const d20Mod = d20 && roller && ((d20.mode === '豁免' ? roller.stats[d20.skill + '豁免'] : undefined) ??
    ((roller.stats[d20.skill + '调整值'] ?? Math.floor((roller.stats[d20.skill] - 10) / 2)) +
      (d20.proficient ? roller.stats['熟练加值'] : 0)))
  const wrongActor =
    !!s.hostCheck && (!roller || !!roller.away || !s.hostCheck.requestId || s.hostCheck.actorId !== roller?.id ||
      s.hostCheck.sheetId !== roller?.link?.id ||
      (m.system === 'coc'
        ? s.hostCheck.rules !== 'CoC 7' || roller.stats[s.hostCheck.skill] !== s.hostCheck.target
        : s.hostCheck.rules !== 'D&D 5e' || d20Mod !== s.hostCheck.modifier))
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
  const draftReply = busy && host.preview && host.preview.event === s.hostPending ? host.preview.text : ''
  const followReply = useRef(true)
  useEffect(() => {
    if (!draftReply) followReply.current = true
    else if (followReply.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [draftReply])
  const locatingClue = term && entries.some((e) => e.name === term)
  const match = (str: string) => str.toLowerCase().includes(term.toLowerCase())
  function search(name = '') {
    setTerm(name)
    setStars(false)
    setPane('查询')
  }
  useEffect(() => {
    function find(e: KeyboardEvent) {
      if (!selected && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !e.altKey) {
        e.preventDefault()
        setPane('查询')
      }
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [selected])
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
  function jump(i: number | string) {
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
            // The legacy table endpoint does not model tracked props.
            props: base.state.props,
            propViews: base.state.propViews,
            actors: reply.state.actors.map((a) => ({
              ...base.state.actors.find(x=>x.id===a.id),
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
  async function hostTurn(turn?: Turn, options: {
    allowAudio?: boolean; books?: string[]; pair?: string; reconnect?: boolean; replayOnly?: boolean; onSaved?: () => void
  } = {}) {
    const { allowAudio = false, books = [], reconnect, replayOnly, onSaved } = options
    let { pair } = options
    if ((busy && !replayOnly) || abortRef.current || syncingCards) return
    if (syncBlocked) {
      setError('请先核对存档同步结果，再继续主持。')
      return
    }
    setBusy(true)
    setError('')
    const controller = new AbortController()
    abortRef.current = controller
    try {
      playEffect(undefined)
      if (pair && s.hostPending) {
        await host.inspect(s.hostPending, controller.signal)
        if (controller.signal.aborted) return
      }
      if (reconnect) {
        const result = await api.post('/table/host/desk', { resume: s.id, recover_pending: !!s.hostPending }, { signal: controller.signal }) as { pair: string }
        pair = result.pair
      }
      if (turn && host.active && monitor && savedRevision && refreshSaved) {
        const result = await host.attach(await savedRevision())
        if (controller.signal.aborted) return
        if (result?.status !== 'connected') {
          if (result?.status === 'sync' && result.revision !== undefined) await refreshSaved(result.revision)
          setError('主持或存档进度已变化，请核对后再发送。')
          return
        }
      } else if (turn && host.active && paired && !(await host.verify())) {
        setError('暂时无法确认 MCP 连接，行动未发送。')
        return
      }
      if (!host.active) media.connect(allowAudio)
      const confirmed = await host.run(s, controller.signal, turn, allowAudio, books, pair, replayOnly, onSaved)
      if (confirmed) {
        media.apply(confirmed)
        playEffect(confirmed.cue?{event:confirmed.event,branch:s.id,scene:confirmed.scene,cue:confirmed.cue}:undefined)
      }
      if (manual && controls.includes(channel) && !input) setChannel('行动')
      if (replayOnly) setLink('connected')
      const pendingTurn=s.turns.at(-1)
      if (!turn && s.hostPending && pendingTurn?.text===input &&
          ((!pendingTurn.privateTo && !pendingTurn.mention && channel==='行动') || pendingTurn.privateTo===channel || pendingTurn.mention && 'mention:'+pendingTurn.mention===channel)) sent()
      return true
    } catch (e) {
      if (controller.signal.aborted) setToast('已停止主持，保留已保存的行动')
      else if (e instanceof DOMException && e.name === 'SaveBlocked') return
      else if (e instanceof TypeError) setError('连接中断，请核对已保存的行动后继续。')
      else setError(e instanceof Error ? e.message : '连接失败，请重试。')
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }
  async function send(text: string) {
    if (!text.trim() || busy || syncingCards || missingPeer) return
    setError('')
    const peer = state.actors.slice(1).find((a) => a.id === channel)
    const named = state.actors.slice(1).find(a => 'mention:'+a.id === channel)
    if ((peer || named) && host.active && ((peer ?? named)?.paused || s.teamOptions.initiative === '暂停')) {
      setError('队友已暂停，请在队伍中恢复。')
      return
    }
    if (peer && (peer.away || peer.paused || peer.location && !host.active)) {
      setError('队友暂停、离队或不在现场。请核对接收人。')
      return
    }
    const query = channel === '询问'
    const note = channel === '笔记'
    const dice = !standIn && !peer && !named && text.startsWith('/r ')
    const own: Turn = {
      role: 'user',
      text,
      speaker: standIn ? teamName(state.actors,standIn.id) : me?.name || '调查员',
      before: state,
      mention: named?.id,
      speakingAs:standIn?.id,
      privateTo: peer?.id || (note || query ? 'player' : undefined),
    }
    if (host.uncertain || s.hostPending || paused || ((host.active || manual) && syncBlocked)) return
    if (host.active && !note && !dice) {
      if (s.hostCheck && !query) {
        setError('请先完成检定或放弃本次检定。')
        return
      }
      if (channel === '对话') own.text = '「' + text + '」'
      await hostTurn({ ...own, hostKind: query ? 'query' : 'action' }, { onSaved: sent })
      return
    }
    try {
      if (manual && controls.includes(channel)) {
        save(manualTurn(s, channel, text))
      } else if (note || dice) {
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
        if (channel === '对话') own.text = '「' + text + '」'
        if (manual) save({ ...s, turns: [...turns, own] })
        else {
          setBusy(true)
          await respond(s, own, save)
        }
      }
      sent()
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
  const teamEnabled = !remote && !!savedRevision && s.mode !== 'assist'
  const locked = host.uncertain || busy || !!s.hostPending || !!s.hostCheck || syncBlocked
  const options = s.teamOptions
  function configure(change: Session['teamOptions']) {
    save({...s,teamOptions:{...options,...change}})
  }
  function updateMate(id:string, change:Partial<Actor>) {
    save({...s,state:{...state,actors:state.actors.map(a=>a.id===id?{...a,...change}:a)}})
  }
  const team = (
    <div className="pt-stack">
      {teamEnabled && state.actors.length > 1 && (
        <div className="pt-card team-card">
          <TeamSection icon={LuUsers} label="队友设置" count={state.actors.length-1}>
            <div className="pt-team-options">
              <div className="pt-team-defaults">
                <label>模式<select disabled={locked} value={options.mode ?? '标准'} onChange={e=>configure({mode:e.target.value})}>
                  {['节省','标准','沉浸'].map(v=><option key={v}>{v}</option>)}
                </select></label>
                <label>主动性<select disabled={locked} value={options.initiative} onChange={e=>configure({initiative:e.target.value})}>
                  {['被动','适中','主动','暂停'].map(v=><option value={v} key={v}>{v==='被动'?'仅点名':v}</option>)}
                </select></label>
                <label>检定<select disabled={locked} value={options.manualDice?'代掷':'自动'} onChange={e=>configure({manualDice:e.target.value==='代掷'})}>
                  <option>自动</option><option>代掷</option>
                </select></label>
              </div>
              {state.actors.slice(1).map(actor => (
                <label key={actor.id}>
                  <span title={teamName(state.actors, actor.id)}>{teamName(state.actors, actor.id)}</span>
                  <select
                    title="暂停后可在交互方式中接管发言，离队或休养将断开主持。"
                    aria-label={teamName(state.actors, actor.id) + ' · 队员状态'}
                    disabled={locked}
                    value={actor.away || (actor.paused ? '暂停' : '同行')}
                    onChange={e => {
                      const value = e.target.value
                      const away = ['离队', '休养'].includes(value) ? value : undefined
                      updateMate(actor.id, { paused: value === '暂停', away })
                      if (host.active && (actor.away || away)) host.stop()
                    }}
                  >
                    {['同行', '暂停', '休养', '离队'].map(v => <option key={v}>{v}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </TeamSection>
        </div>
      )}
      {teamCardActors(state.actors, displayTurns).map((actor) => (
        <TeamCard
          key={actor.id}
          actor={actor}
          displayName={teamName(state.actors,actor.id)}
          location={teamEnabled && actor.id !== me.id
            ? actor.location || (!actor.away && state.scene) || undefined
            : undefined}
          tracked={props.filter(p=>p.owner===actor.id)}
          onProp={inspectProp}
          loot={actor.id === me?.id ? state.loot : undefined}
          card={actor.link && cards[actor.link.id]}
          busy={busy}
          onEdit={() => {
            if (s.hostCheck || s.hostPending || host.active) {
              setError('请先完成或放弃检定，并停止 AI 主持再换卡。')
              return
            }
            if (actor.id !== me.id && actor.location) { setError("请先让队友归队再换卡。"); return }
            if (actor.id !== me.id && props.some(p=>p.owner===actor.id)) {
              setError('请先转交此人的追踪道具再换卡。')
              return
            }
            setEdit(actor)
            setChoice(actor.link?.id ?? '')
            setPane('更换角色卡')
          }}
          onSearch={search}
        />
      ))}
      {teamEnabled && !host.active && <button disabled={locked} onClick={()=>{
        setEdit({id:'',name:'',stats:{},items:[]});setChoice('');setPane('添加队友')
      }}>添加队友</button>}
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
      onProp={inspectProp}
    />
  )
  return (
    <div
      className="pt-root pt-game fade-in"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !selected) setPane('')
      }}
    >
      <header className="pt-row">
        <Link to={'/play?module=' + m.id}>
          <LuChevronLeft />
          存档
        </Link>
        {savedRevision && refreshSaved && !remote ? (
          <WorldDesk key={s.id} branch={s.id} revision={savedRevision} refresh={refreshSaved} disabled={busy || !!s.hostPending || !!syncBlocked}>
            <span className="wd-location">{state.scene} {state.time}</span>
            <span className="wd-clock">{state.time?.match(/\d{2}:\d{2}/)?.[0] || state.scene}</span>
          </WorldDesk>
        ) : <strong title={[state.scene, state.time].filter(Boolean).join(' ')}>
          <LuMapPin />
          {state.scene} {state.time}
        </strong>}
        <div className="pt-row" style={{ marginLeft: 'auto' }}>
          {(teamEnabled || remote) && monitor && (paired || host.active || link === 'paused') ? (
            <HostConnection remote={remote} provider={remote && host.provider === 'local' ? 'mcp' : host.provider} status={linkStatus} checked={checkedAt}
              connected={host.active && !host.uncertain} busy={busy} pending={!!s.hostPending}
              blocked={!!(syncingCards || syncError || syncBlocked)}
              check={() => {
                if (remote) void checkBinding(true)
                else if (!host.active && (link === 'changed' || link === 'occupied')) host.setConfirm(true)
                else if (host.active || host.provider === 'auto') void checkBinding(true)
                else { setMcp(host.provider === 'mcp'); host.setConfirm(true) }
              }}
              configure={() => { setSwitching(host.active); setMcp(false); host.setConfirm(true) }}
              pause={() => host.setConfirm(true)} />
          ) : teamEnabled && (
            <button
              disabled={busy || (!host.active && (syncingCards || !!syncError || syncBlocked))}
              title={host.active || paused ? `AI 主持 · ${hostPhase(s, host.active, busy)}` : '选择 AI 主持此存档'}
              aria-pressed={host.active}
              onClick={() => {
                if (missingModule && !host.active) setRequestedHost(true)
                else host.setConfirm(true)
              }}
            >
              {manual ? '手动主持' : paused ? 'AI 已暂停' : 'AI 主持'}
            </button>
          )}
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
      {effect && host.active && effect.branch===s.id && effect.scene===state.scene &&
        <PropEffect key={effect.event} cue={effect.cue} onSkip={()=>{media.skip();playEffect(undefined)}}/>}
      {!!pinned.length && <div className="prop-pinned">
        <button aria-expanded={!folded} onClick={()=>fold(!folded)}>常驻道具 · {pinned.length}</button>
        {!folded && propLinks(pinned.map(p=>p.id))}
      </div>}
      <div className="pt-body">
        {showTeam && <aside className="pt-team">{team}</aside>}
        <div ref={log} onScroll={event => {
              const el = event.currentTarget
              followReply.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
            }} className="pt-log">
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
            {conversation.map(({ turn: t, index: i, anchor }) => {
              if (t.role === 'assistant' && !t.text && !t.propIds?.length && !t.propPreviews?.length && !t.favorite) return null
              const result = t.role === 'system' && !t.note ? readRoll(t.text) : undefined
              const isCompanion =
                t.role === 'assistant' &&
                (!!t.speakerId || !!t.speaker && state.actors.slice(1).some((a) => a.name === t.speaker))
              return (
                <article
                  key={anchor}
                  id={'pt-turn-' + anchor}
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
                      {t.mention && '点名 ' + teamName(state.actors,t.mention) + ' · '}
                      {t.privateTo ? t.role==='user' && t.privateTo!=='player' ? '私聊 '+teamName(state.actors,t.privateTo)+' · ' : '私密 · ' : ''}
                      {t.hostKind==='roll' && t.hostCheck?.actorId && teamName(state.actors,t.hostCheck.actorId)+' · '}
                      {t.companion?.relayed && '主持转述 · '}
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
                    {t.before && t.role === 'user' && !manual && !host.active && !s.hostPending && !paused && (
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
                    {isCompanion && t.companion ? (
                      <>
                        {t.companion.action && <div>{renderText(t.companion.action)}</div>}
                        {t.companion.gesture && <div className="pt-mate-gesture">{renderText(t.companion.gesture)}</div>}
                        {t.companion.speech && <div>{renderText(t.companion.speech)}</div>}
                        {t.companion.intent && <div className="pt-mate-intent">
                          <span title="队友想做的事，尚未执行">行动提议</span>{renderText(t.companion.intent)}
                        </div>}
                      </>
                    ) : result ? (
                      <CheckResult roll={result} />
                    ) : t.note && t.speaker === '玩家推测' ? (
                      <Theory text={t.text} entries={entries} render={renderText} />
                    ) : t.role === 'system' && !t.speaker && !t.note ? (
                      <StatusLines text={t.text} render={renderText} />
                    ) : (
                      renderText(t.text)
                    )}
                  </div>
                  {t.propPreviews?.map((text,j)=><div key={j} className="prop-text">{text}</div>)}
                  {propLinks(t.propIds)}
                </article>
              )
            })}
            {draftReply && (
              <article className={chat ? 'pt-card assistant' : 'assistant'} aria-busy="true">
                <div className="pt-row"><b><LuScroll />{m.system === 'coc' ? '守秘人' : '地下城主'}</b></div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{draftReply}</div>
              </article>
            )}
            {!deployment && state.exploration?.rooms?.length && state.exploration.scene && state.exploration.scene === state.scene ? <ExplorationMap key={s.id} branch={s.id} map={state.exploration}
              disabled={!!(busy || s.hostPending || s.hostCheck || syncBlocked || !host.active)}
              choose={text=>{setChannel('行动');setInput(text);setPane('')}}/> : null}
            {deployment && <LiveDeployment key={JSON.stringify([s.id,state.scene,deployment.image])} board={deployment}
              pending={!!pendingBoard||busy||!!s.hostPending}
              submit={host.active && !host.uncertain && !syncingCards && !syncBlocked && !missingPeer && !s.hostCheck && !standIn && me
                ? (action,text)=>{void hostTurn({role:'user',speaker:me.name,text,before:state,hostKind:'action',pieceAction:{...action,branch:s.id}})}
                : undefined} />}
            {art?.filter(a=>a.kind!=='map'||(!deployment && !state.exploration && !m.mapVersion && (!s.codexHost || media.image === a.id))).map((a) => (
                <img
                  key={a.id}
                  onError={(e) => { e.currentTarget.hidden = true }}
                  onLoad={(e) => { e.currentTarget.hidden = false }}
                  style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain' }}
                  src={mediaUrl('/maps/' + encodeURIComponent(a.id) + '/file')}
                  alt={a.title}
                />
              ))}
            <Floating
              text={host.confirm ? '' : busy ? draftReply ? '正在书写…' : '正在回应…' : error || toast}
              busy={!!busy}
              error={!!error}
              cancel={working && !remote ? () => {
                if (managed && host.active) host.stop()
                abortRef.current?.abort()
              } : undefined}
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
                  onProp={inspectProp}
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
              ) : (pane === '更换角色卡' || pane === '添加队友') && edit ? (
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
                          const replacement = fromSheet(m.system, card)
                          if (edit.id===me.id) replacement.id=edit.id
                          const next = {
                            ...state,
                            actors: edit.id ? state.actors.map((x) => (x.id === edit.id ? replacement : x)) : [...state.actors,replacement],
                          }
                          save({
                            ...s,
                            state: next,
                            turns: [
                              ...turns,
                              {
                                role: 'system',
                                text: [
                                  (edit.id ? edit.name + ' → ' : '加入 · ') + replacement.name,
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
                    {edit.id?'更换并重置本局角色状态':'加入队伍'}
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
                    state.actors.map((a) => <ActorResult actor={backpack(a, state.props)} key={a.id} match={match} />)}
                  {!stars &&
                    entries
                      .filter((e) => match(e.name + e.kind + e.text))
                      .map((e, i) => <ClueResult key={i} entry={e} state={state} onProp={inspectProp} />)}
                  {conversation.map(
                    ({ turn: t, index: i, anchor }) =>
                      (!stars || t.favorite) &&
                      match((t.speaker || '') + t.text) && (
                        <button
                          className="pt-locate"
                          key={anchor}
                          title={locatingClue ? `第 ${i + 1} 条` : undefined}
                          onClick={() => jump(anchor)}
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
        {syncError && <div className="pt-notice pt-notice--alert" role="alert">{syncError}
          <button disabled={syncingCards} onClick={() => setCardRetry(n => n + 1)}>重试读取</button>
        </div>}
        {missingModule && paused && (
          <div className="pt-notice pt-notice--alert" role="alert">
            <span className="pt-notice__label">模组暂无开场资料</span>
            <div className="pt-notice__actions">
              <Link className="pt-notice__primary" to={'/prep?module=' + encodeURIComponent(m.id)}>补充模组</Link>
              <Link to="/play">另选存档</Link>
            </div>
          </div>
        )}
        {wrongActor && (
          <div className="pt-notice pt-notice--alert" role="alert">
            <span className="pt-notice__label">角色或检定版本已变化，请放弃旧检定。</span>
            <div className="pt-notice__actions">
              <button disabled={busy} onClick={() => save({ ...s, hostCheck: undefined })}>
                放弃旧检定
              </button>
            </div>
          </div>
        )}
        {s.hostPending && !busy && !syncBlocked && (
          <div className="pt-notice pt-notice--alert" role="alert">
            <span className="pt-notice__label">
              <LuRefreshCw size={14} aria-hidden="true" />
              上次行动待回应
            </span>
            <div className="pt-notice__actions">
              {savedRevision && !missingModule && (!remote || host.active) && (
                <button
                  className="pt-notice__primary"
                  disabled={syncingCards || !!syncError || (monitor && (!checkedAt || host.uncertain))}
                  onClick={() => {
                    if (host.active && managed) void hostTurn()
                    else host.setConfirm(true)
                  }}
                >
                  继续主持
                </button>
              )}
              {!remote && <button disabled={monitor && (!checkedAt || host.uncertain)} onClick={() => save({ ...s, hostPending: undefined })}>保留记录并跳过</button>}
            </div>
          </div>
        )}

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
            busy={busy || !!s.hostPending || syncingCards || !!((host.active || manual) && syncBlocked)}
            rollerName={roller && roller!==me?teamName(state.actors,roller.id):undefined}
            requested={host.active && !wrongActor && !s.hostPending ? s.hostCheck : undefined}
            onDecline={() => save({ ...s, hostCheck: undefined })}
            onCheck={(text, hostDice) =>
              void hostTurn({
                hostDice,
                role: 'system',
                speaker: '掷骰',
                text,
                before: state,
                hostKind: 'roll',
                hostCheck: s.hostCheck,
              })
            }
            onOpen={() => setPane('')}
            record={(text) =>
              save({
                ...s,
                turns: [...turns, { role: 'system', speaker: '掷骰', text, before: state }],
              })
            }
          />
          {media.controls && (
            <button type="button" title={media.muted ? '恢复场景音频' : '静音场景音频'}
              aria-label="静音场景音频" aria-pressed={media.muted} onClick={media.toggle}>
              {media.muted ? <LuVolumeX /> : <LuVolume2 />}
            </button>
          )}
          {!manual && (!monitor || !host.active || host.uncertain) && (paired || paused || host.uncertain) && (
            <span className="pt-link-state" role="status" aria-live="polite" data-ok={host.active && !host.uncertain && !syncBlocked}>
              {paired ? 'MCP' : 'AI'} {linkStatus}
              {paused && !busy && !s.hostPending && !syncBlocked && !syncingCards && !syncError && !missingModule && (
                <button type="button" onClick={() => {
                  if (remote) void checkBinding(true)
                  else if (managed && host.provider === 'auto' && link !== 'changed' && link !== 'occupied') void checkBinding(true)
                  else if (link === 'pair') { setMcp(true); host.setConfirm(true) }
                  else if (!managed && (desk?.automatic || host.provider === 'auto')) void hostTurn(undefined, { reconnect: true })
                  else host.setConfirm(true)
                }}>{remote ? '重新检查' : '重新连接'}</button>
              )}
            </span>
          )}
          <span className="pt-soundboard" ref={setLauncherHost} />
        </div>
        <form
          className="pt-row"
          onSubmit={(e) => {
            e.preventDefault()
            void send(input)
          }}
        >
          {standIn && <span className="pt-address" role="status">接管发言 · {teamName(state.actors,standIn.id)}</span>}
          {recipient && !missingPeer && <span className="pt-address" role="status">
            {channel===recipient.id?'仅私聊':'公开点名'} · {teamName(state.actors,recipient.id)}
          </span>}
          <select
            disabled={busy && !(host.active && s.hostPending)}
            aria-label="交互方式"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
          >
            {missingPeer && (
              <option value={channel} disabled>
                请选择接收人
              </option>
            )}
            {channels.map((k) => (
              <option key={k}>{k}</option>
            ))}
            {standIns.map(a=><option key={'stand:'+a.id} value={'stand:'+a.id}>接管 · {teamName(state.actors,a.id)}</option>)}
            {host.active && state.actors.slice(1).filter(a=>!a.away && !a.paused).map(a=>(
              <option key={'mention:'+a.id} value={'mention:'+a.id}>公开点名 · {teamName(state.actors,a.id)}</option>
            ))}
            {state.actors.slice(1).filter(a=>!a.away && !a.paused).map((a) => (
              <option value={a.id} key={a.id}>私聊 · {teamName(state.actors,a.id)}</option>
            ))}
          </select>
          <div className="pt-row pt-composer">
            <textarea
              aria-label="输入"
              ref={draft}
              rows={1}
              maxLength={8000}
              disabled={busy && !(host.active && s.hostPending)}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                manual && controls.includes(channel)
                  ? channel === '主持' ? '输入主持叙事…'
                    : channel === '更正场景' ? '新场景名'
                    : channel === '更正裁定' ? '上次检定的新裁定…' : '更正后的数值'
                  : channel === '询问'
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
            <button
              style={goldBtn}
              disabled={
                busy || host.uncertain || syncingCards || missingPeer || !!s.hostPending || !!paused || ((host.active || manual) && syncBlocked) || !input.trim()
              }
            >
              <LuSend />
              {syncingCards ? '同步角色卡…' : '发送'}
            </button>
          </div>
        </form>
      </footer>
      {selected && opened && <PropCard key={viewKey} item={selected} generatedArt={generatedArt} module={m} state={state}
        view={state.propViews?.[viewKey]??{}}
        blocked={opened.version!==(selected.version??selected.origin)?'道具已变化，请重新打开。':
          selected.owner!==me?.id?'当前由队友持有。':s.hostCheck?'请返回骰盘完成检定。':
          busy||syncingCards||s.hostPending||syncBlocked?'请等待存档同步。':paused?'请先恢复主持连接。':
          !host.active && input?'请先处理输入框中的草稿。':undefined}
        onView={view=>{if(!busy&&!s.hostPending&&!syncBlocked)save({...s,state:{...state,propViews:{...state.propViews,[viewKey]:view}}})}}
        onClose={()=>openProp(undefined)} onAction={actOnProp}/>
      }
      {!remote && host.confirm && (
        <TableConfirmDialog
          options={{
            title: switching ? '切换主持方式？' : host.takeover
              ? '接管此存档？'
              : host.active
                ? '停止 AI 主持？'
                : '由 AI 主持此存档？',
            confirmDisabled: recovery === 'checking' || recovery === 'failed',
            message: switching ? '将暂停所有窗口的当前主持，保留存档并连接新主持。' : host.takeover
              ? '此存档已有主持连接。接管会中止另一窗口的回应，保留已经保存的行动。'
              : host.active
                ? managed ? '暂停该存档所有窗口的主持，保留当前进度。' : '保留当前进度，断开本次主持连接。已发给模型的资料无法收回。'
                : [
                    binding && '战役「' + (host.reviewed?.name ?? binding.name) + '」',
                    `《${m.title}》 · ${s.title}`,
                    turns.length > 0 && resumeInfo,
                    recoveryMessage[recovery],
                    state.actors.length>1 && '队友使用本机 Codex 独立回应并消耗额度。私聊只发给对应队友。离队或归队将暂停主持。',
                    s.mode==='party' && '本次切换保留原有记录，可暂停后切回内置主持。',
                    '所选 AI 可读取模组、角色、本分支公开记录及主持备忘。模型请求消耗账户额度。',
                    '可暗骰、控制 NPC 和结算战斗。' +
                      '只更新此分支，不改原卡或正式战役。',
                  ].filter(Boolean).join('\n'),
            provider: host.active && !switching ? undefined : { branch: original.id, mcp, setMcp },
            extra: (
              <>
                {conflict && binding && (
                  <p role="alert" style={{ margin: 0, overflowWrap: 'anywhere', fontSize: 13.5, color: 'var(--danger)' }}>
                    {original.hostCampaign?.revision == null ? '原存档未记录战役版本' :
                      `正式战役已更新（${original.hostCampaign.revision} → ${host.reviewed?.revision}）`}。
                    续跑会沿用原分支，不自动合并战役变化。{' '}
                    <Link to={'/campaigns/' + encodeURIComponent(binding.id) + '/overview'}
                      style={{ color: 'var(--gold)' }}>核对正式战役</Link>
                  </p>
                )}
                {(paused || manual) && !host.active && !host.takeover && (
                  <div className="tcd-panel">
                    <span className="tcd-hint">切换其他主持方式</span>
                    <div className="tcd-input-row" style={{ flexWrap: 'wrap' }}>
                      {!manual && (
                        <button
                          type="button"
                          className="tcd-mode-btn"
                          onClick={() => {
                            host.setConfirm(false)
                            setRequestedHost(false)
                            if (!input) setChannel('主持')
                            save({ ...s, codexHost: undefined, hostCheck: undefined, hostEnded: undefined, hostManual: true })
                          }}
                        >
                          {s.hostCheck ? '放弃检定并手动主持' : '手动主持'}
                        </button>
                      )}
                      {!m.prepared && (
                        <button
                          type="button"
                          className="tcd-mode-btn"
                          onClick={() => {
                            host.setConfirm(false)
                            setRequestedHost(false)
                            if (manual && controls.includes(channel) && !input) setChannel('行动')
                            if (s.codexHost || s.hostCheck || manual)
                              save({ ...s, codexHost: undefined, hostCheck: undefined, hostEnded: undefined, hostManual: undefined })
                          }}
                        >
                          {s.hostCheck ? '放弃检定并切回内置主持' : '切回内置主持'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            ),
            confirmLabel: switching ? '切换主持' : host.takeover
              ? '断开原连接并接管'
              : host.active
                ? '停止主持'
                : conflict ? '按原分支续跑' : '连接并主持',
            checkboxLabel: switching ? undefined : host.active ? '先生成本次回顾（消耗账户额度）'
              : media.hasAudio ? '允许播放模组音频并向主持提供曲目名' : undefined,
            books: host.active ? undefined : m.resources?.filter(r => r.kind === 'book'),
            onConfirm: (checked, books, pair) => {
              if (switching) {
                void host.pauseShared().then(() => hostTurn(undefined, { pair }))
                  .catch(() => setError('暂停原主持失败，请检查连接。'))
              } else if (host.active && checked)
                void hostTurn({ role: 'user', speaker: '玩家', text: '回顾并暂停本次冒险。', hostKind: 'recap' })
              else if (host.active && managed) {
                void host.pauseShared().then(() => setLink('paused'))
                  .catch(() => setError('暂停主持失败，请检查连接。'))
              } else if (host.active) host.stop()
              else
                void hostTurn(
                  !turns.length
                    ? {
                        role: 'user',
                        speaker: '玩家',
                        text: '请开始冒险，描述我所在的场景。',
                        hostKind: 'action',
                        before: state,
                      }
                    : undefined,
                  { allowAudio: checked && media.hasAudio, books, pair,
                    reconnect: !!(s.hostPending && desk?.automatic && !pair && !checked && !books?.length && !host.takeover) }
                )
            },
          }}
          onClose={() => {
            setSwitching(false)
            host.setConfirm(false)
            setRecovery('')
            host.setTakeover(false)
          }}
        />
      )}
    </div>
  )
}
