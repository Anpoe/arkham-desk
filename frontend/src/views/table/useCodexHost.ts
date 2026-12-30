import { useEffect, useRef, useState } from 'react'
import api from '../../api/client'
import { requestId } from './tableDraft'
import { applyPropChanges, type PropChange } from './tableProps'
import { changes } from './playHelpers'
import { listenForHostChanges, signalHostChange } from './hostSignal'
import type { HostCheck, Session, Turn, LiveBoard } from './store'

export type MediaCue = { deployment?: {x:number;y:number;side:string;token:string|null}[] } & Partial<Record<'image' | 'audio' | 'music' | 'effect' | 'prompt', string | null>>

type TeamChange = {
  actorId: string
  sheetId?: string | null
  location?: string
  task?: string
  resources?: Reply['resources']
  effects?: Reply['effects']
  conditions?: Reply['conditions']
  injury?: string
  inventory?: { item: string; amount: number; before: number }[]
  log?: string[]
}

export function teamName(actors: Session['state']['actors'], id: string) {
  const actor = actors.find(a => a.id === id)
  if (!actor) return '已离队'
  const same = actors.filter(a => a.name === actor.name).map(a => a.id).sort()
  return same.length < 2 ? actor.name : actor.name + ' · ' + (same.indexOf(id) + 1)
}

type Reply = {
  speakerId?: string
  companion?: Turn['companion']
  voices?: { actorId: string; afterParagraphs?: number; text: string; companion?: Turn['companion']; witnesses: string[]; privateTo?: string }[]
  teamChanges?: TeamChange[]
  cue?: import('./PropEffect').Cue
  deployment?: LiveBoard | null
  exploration?: Session['state']['exploration']
  propId?: string
  propChanges?: PropChange[]
  media?: MediaCue
  sources?: { title: string; page: number }[]
  log?: string[]
  injury?: string
  effects?: Session['state']['actors'][number]['hostEffects']
  transfers?: { source: string; destination: string; item: string; before: number; amount: number }[]
  event: string
  text: string
  check?: HostCheck
  clues: { name: string; text: string }[]
  scene?: string
  time?: string
  combatRound?: number
  ruling?: { decision: string; basis: string; source: number }
  resources?: Record<string, { before: number; after: number }>
  inventory?: { action: 'add' | 'remove'; item: string; amount?: number }[]
  conditions?: Record<string, number>
}

export function hostPhase(s: Session, active: boolean, busy: boolean) {
  if (busy) return '主持回应中'
  if (!active) return s.hostPending ? '连接中断' : s.hostEnded ? '本次已结束' : '已暂停'
  return s.hostCheck ? '等待检定' : '等待玩家'
}

export function manualTurn(s: Session, channel: string, input: string): Session {
  if (!s.hostManual || s.hostPending || s.hostCheck || s.codexHost || !input.trim())
    throw Error('请先暂停并接管主持。')
  const before = s.state
  const [me, ...others] = before.actors
  let state = before
  let text = input.trim()
  const narration = channel === '主持'
  if (channel === '更正裁定') {
    const source = s.turns.findLastIndex((t) => t.hostKind === 'roll' && !t.privateTo && !t.note)
    if (source < 0) throw Error('当前分支没有可更正的公开检定。')
    if (text.length > 500) throw Error('裁定限 500 字。')
    text = `第 ${source + 1} 条检定 · ${text}`
  } else if (channel === '更正场景') {
    if (text.length > 120 || /[\r\n]/.test(text)) throw Error('场景名限一行，最多 120 字。')
    state = { ...before, scene: text }
    text = `场景 · ${before.scene || '未定'} → ${text}`
  } else if (!narration) {
    const key = /^更正 (HP|MP|SAN|幸运)$/.exec(channel)?.[1]
    if (!key || !Number.isSafeInteger(me.stats[key])) throw Error('角色数值已变化，请重新选择。')
    const max = key === 'HP' || key === 'MP' ? 9999 : 99
    if (!/^\d{1,4}$/.test(text) || +text > max) throw Error(`请输入 0 到 ${max} 之间的整数。`)
    const actor = { ...me, stats: { ...me.stats, [key]: +text } }
    if (key === 'HP' || key === 'MP')
      actor.hostBaseline = { ...me.hostBaseline, [key]: Math.max(me.hostBaseline?.[key] ?? 0, me.stats[key], +text) }
    state = { ...before, actors: [actor, ...others] }
    text = `${me.name} · ${key} ${me.stats[key]} → ${+text}`
  }
  const turn: Turn = narration
    ? { role: 'assistant', speaker: '手动主持', text, before }
    : { role: 'system', speaker: '人工更正', text, before }
  return { ...s, state, turns: [...s.turns, turn] }
}

export function applyHostReply(s: Session, reply: Reply): Session {
  const last = s.turns.at(-1)
  if (!s.hostPending || reply.event !== s.hostPending || last?.hostEvent !== reply.event)
    throw Error('行动已变化，未应用旧回应。')
  const recap = last.hostKind === 'recap'
  const whisper = last.hostKind === 'action' && !!last.privateTo
  if (whisper && reply.speakerId !== last.privateTo) throw Error('私聊接收人已变化。')
  const query = last.hostKind === 'query' || recap || whisper
  const me = s.state.actors[0]
  const actor = { ...me, stats: { ...me.stats }, items: [...me.items] }
  if (!query) {
    for (const [key, { before, after }] of Object.entries(reply.resources ?? {})) {
      if (
        !['HP', 'MP', 'SAN', '幸运', '临时HP'].includes(key) ||
        actor.stats[key] !== before ||
        !Number.isSafeInteger(after) ||
        after < 0
      )
        throw Error('角色数值已变化，请核对后重试。')
      if (key === 'HP' || key === 'MP') {
        actor.hostBaseline = {
          ...actor.hostBaseline,
          [key]: Math.max(actor.hostBaseline?.[key] ?? 0, before),
        }
      }
      actor.stats[key] = after
    }
    if (reply.injury !== undefined) actor.hostInjury = reply.injury || undefined
    if (reply.conditions) actor.hostConditions = reply.conditions
    for (const { action, item, amount = 1 } of reply.inventory ?? []) {
      if (!Number.isInteger(amount) || amount < 1 || amount > 100) throw Error('消耗数量无效。')
      if (action === 'add' && amount === 1) actor.items.push(item)
      else if (action === 'remove') {
        for (let n = 0; n < amount; n++) {
          const index = actor.items.indexOf(item)
          if (index < 0) throw Error('背包已变化，请核对后重试。')
          actor.items.splice(index, 1)
        }
      } else throw Error('背包已变化，请核对后重试。')
    }
  }
  const actors = [actor, ...s.state.actors.slice(1).map(a => ({ ...a, items: [...a.items] }))]
  const teamLog: string[] = []
  const teamActions: Turn[] = []
  for (const change of query ? [] : reply.teamChanges ?? []) {
    const mate = actors.slice(1).find(a => a.id === change.actorId)
    if (!mate || mate.away || mate.link?.id !== (change.sheetId ?? undefined)) throw Error('队友已变化，请重新核对。')
    const name = teamName(actors, mate.id)
    mate.stats = { ...mate.stats }
    for (const [key, { before, after }] of Object.entries(change.resources ?? {})) {
      if (!['HP','SAN','MP','幸运','临时HP'].includes(key) || mate.stats[key] !== before ||
          !Number.isSafeInteger(after) || after < 0) throw Error('队友数值已变化。')
      mate.stats[key] = after
      mate.hostBaseline = {...mate.hostBaseline, [key]: Math.max(before, mate.hostBaseline?.[key] ?? 0)}
      teamLog.push(name + ' · ' + key + ' ' + before + ' → ' + after)
    }
    for (const {item, before, amount} of change.inventory ?? []) {
      if (!Number.isInteger(amount) || amount < 1 || amount > before || mate.items.filter(i=>i===item).length !== before)
        throw Error('队友物品归属已变化。')
      for(let i=0;i<amount;i++) mate.items.splice(mate.items.indexOf(item),1)
      teamLog.push(name + ' · 消耗 ' + item + ' × ' + amount)
    }
    if (change.location !== undefined) mate.location = change.location || undefined
    if (change.task !== undefined) {
      if (change.task !== mate.task && /^(声明|完成|取消|集合|分队)( · |$)/.test(change.task)) {
        teamActions.push({ role: 'assistant', speakerId: mate.id, speaker: name, text: change.task,
          companion: { action: change.task, speech: '', gesture: '', intent: '' } })
      }
      mate.task = change.task
    }
    if (change.injury !== undefined) mate.hostInjury = change.injury || undefined
    if (change.conditions) mate.hostConditions = change.conditions
    if (change.effects) mate.hostEffects = change.effects
    for (const entry of change.log ?? []) teamLog.push(name + ' · ' + entry)
  }
  const loot = [...(s.state.loot ?? [])]
  if (!query && reply.effects) actor.hostEffects = reply.effects
  if (!query && reply.transfers) {
    const bags = new Map(actors.map((a, i) => [i ? 'ally' + i : 'pc', a.items]))
    bags.set('pool', loot)
    for (const { source, destination, item, before, amount } of reply.transfers) {
      const from = bags.get(source)
      const to = bags.get(destination)
      if (!to || source === destination || !Number.isInteger(amount) || amount < 1 || amount > 100 ||
        (source === 'new' ? destination !== 'pool' || before !== 0 :
          !from || from.filter(x => x === item).length !== before || before < amount))
        throw Error('战利品数量或归属已变化，请核对后重试。')
      for (let i = 0; i < amount; i++) {
        if (from) from.splice(from.indexOf(item), 1)
        to.push(item)
      }
    }
  }
  const updated = !query && reply.propChanges?.length
    ? applyPropChanges(s.state, reply.event, reply.propChanges)
    : undefined
  const propIds = [...new Set([...(updated?.propIds ?? []), ...(!query && reply.propId ? [reply.propId] : [])])]
  const known = [...s.state.known]
  let discoveries = { ...s.state.discoveries }
  const round = s.turns.filter(t => t.role === 'user' && !t.privateTo && !t.note && t.hostKind !== 'recap').length
  if (!query)
    reply.clues.forEach((clue, index) => {
      if (known.some((e) => !e.secret && e.name === clue.name && e.text === clue.text)) return
      const id = reply.event + '-' + index
      known.push({ name: clue.name, text: clue.text, id, kind: '线索', ...(reply.propId ? {propId:reply.propId} : {}) })
      const prior = Object.hasOwn(discoveries, clue.name) ? discoveries[clue.name] : []
      const rows = [...prior, {
        entryId: id, kind: '线索', text: clue.text, stage: '获得证据', holders: [me.id],
        turn: Math.max(round, 1), time: reply.time ?? s.state.time, evidence: [],
        method: last.hostKind === 'roll' && last.hostCheck ? last.hostCheck.skill + '检定' : '调查',
      }]
      discoveries = { ...discoveries, [clue.name]: rows }
    })
  const state = query
    ? s.state
    : {
        ...s.state,
        exploration: reply.exploration,
        deployment: reply.deployment ?? undefined,
        scene: reply.scene || s.state.scene,
        time: reply.time ?? s.state.time,
        known,
        ...(reply.clues.length ? { discoveries } : {}),
        actors,
        ...(reply.transfers ? { loot } : {}),
        ...(updated ? { props: updated.props, propViews:updated.propViews } : {}),
      }
  // Inventory is recorded per operation below, including a stack disappearing in full.
  const delta = changes(s.state, query ? state : {
    ...state, actors: [{ ...actor, items: me.items }, ...state.actors.slice(1)],
  })
  if (!query) {
    if (reply.time && reply.time !== s.state.time) delta.push('时间 · ' + reply.time)
    for (const source of reply.sources ?? []) delta.push(`规则依据 · 《${source.title}》文件第 ${source.page} 页`)
    delta.push(...(reply.log ?? []), ...teamLog)
  }
  if (!query && reply.ruling) {
    const { decision, basis, source } = reply.ruling
    delta.push(`临时裁定 · ${decision}`, `依据 · 第 ${source} 条「${basis}」`)
  }
  if (!query && reply.combatRound !== undefined) {
    delta.push(reply.combatRound ? `战斗 · 第 ${reply.combatRound} 轮` : '战斗 · 已结束')
  }
  if (!query && reply.conditions) {
    for (const key of new Set([...Object.keys(me.hostConditions ?? {}), ...Object.keys(reply.conditions)])) {
      const remaining = reply.conditions[key]
      if (me.hostConditions?.[key] !== remaining)
        delta.push(`状态 · ${key} · ${remaining ? '剩余 ' + remaining + ' 轮' : '已解除'}`)
    }
  }
  if (!query)
    for (const { action, item, amount = 1 } of reply.inventory ?? []) {
      if (amount > 1) delta.push(`消耗 · ${item} × ${amount}`)
      else delta.push((action === 'add' ? '获得 ' : '移除 ') + item)
    }
  const propPreviews=propIds.flatMap(id=>{
    const panel=state.props?.find(row=>row.id===id)?.panel
    return panel?.mode==='message' ? [panel.text.slice(0,240)] : []
  })
  const added: Turn[] = [
    {
      role: 'assistant',
      text: reply.text,
      ...(propIds.length ? { propIds } : {}),
      ...(propPreviews.length ? { propPreviews } : {}),
      privateTo: last.privateTo,
      speakerId: reply.speakerId,
      companion: reply.speakerId ? reply.companion : undefined,
      speaker: recap ? '本次回顾' : reply.speakerId ? teamName(actors,reply.speakerId) : undefined,
    },
  ]
  if (!query) for (const v of reply.voices ?? []) {
    if (!actors.slice(1).some(a => a.id === v.actorId) || (v.privateTo && v.privateTo !== v.actorId))
      throw Error('队友发言来源已变化。')
    added.push({role:'assistant', speakerId:v.actorId, speaker:teamName(actors,v.actorId),
      text:v.text, afterParagraphs:v.afterParagraphs, companion:v.companion, privateTo:v.privateTo || undefined, witnesses:v.witnesses})
  }
  added.push(...teamActions)
  const checker = actors.find(a => a.id === (reply.check?.actorId ?? me.id))
  if (!query && reply.check && (!checker || checker.away || (reply.check.actorId && checker.link?.id !== reply.check.sheetId)))
    throw Error('检定角色已变化。')
  if (delta.length) added.push({ role: 'system', text: delta.join('\n') })
  return {
    ...s,
    hostPending: undefined,
    hostEnded: recap || undefined,
    hostCheck: query
      ? s.hostCheck
      : reply.check && {
          ...reply.check,
          actorId: checker!.id,
          sheetId: checker!.link?.id,
        },
    state,
    turns: [...s.turns, ...added],
  }
}

function release(branch: string, token: string) {
  void api.post('/table/host', { action: 'stop', branch, token }).catch(() => {})
}

export type HostBinding = {
  status: 'sync' | 'unbound' | 'changed' | 'paused' | 'pair' | 'authorize' | 'offline' |
    'unavailable' | 'occupied' | 'busy' | 'connected' | 'pending' | 'replay'
  revision?: number
  provider?: 'auto' | 'local' | 'mcp'
  token?: string
  play_id?: string
  grant?: string
}

export function useCodexHost(
  branch: string,
  save: (s: Session, display?: 'confirmed') => void,
  savedRevision?: () => Promise<number>,
  campaign?: Session['hostCampaign'],
  remember = false,
  remote = false
) {
  const connection = useRef<string | undefined>(undefined)
  const grant = useRef<string | undefined>(undefined)
  const expiry = useRef<number | undefined>(undefined)
  const shared = useRef(false)
  const epoch = useRef(0)
  const [active, setActive] = useState(false)
  const [board, setBoard] = useState<{event:string; value:LiveBoard|null}>()
  const [preview, setPreview] = useState<{ event: string; text: string }>()
  const [provider, setProvider] = useState<'local' | 'mcp' | 'auto'>('local')
  const [uncertain, setUncertain] = useState(false)
  const verifyConnection = useRef<() => Promise<boolean>>(async () => false)
  const [confirm, setConfirm] = useState(false)
  const [takeover, setTakeover] = useState(false)
  const [recovery, setRecovery] = useState('')
  const checked = useRef<string | undefined>(undefined)
  const [reviewed, setReviewed] = useState<Session['hostCampaign']>()
  async function inspect(event: string | undefined, signal: AbortSignal) {
    if (!savedRevision) return
    const revision = await savedRevision()
    const result = (await api.post('/table/host', {
      action: 'inspect', branch, event, revision, token: requestId(), campaign: campaign?.id,
    }, { signal })) as { status: string; campaign?: Session['hostCampaign'] }
    if (signal.aborted) return
    if (campaign && (campaign.id !== result.campaign?.id || result.campaign.revision === undefined))
      throw Error('无法核对战役。')
    setReviewed(result.campaign)
    checked.current = result.status === 'ready' ? event : undefined
    setRecovery(result.status)
  }

  useEffect(() => {
    function disconnect() {
      window.clearTimeout(expiry.current)
      const token = connection.current
      connection.current = undefined
      epoch.current++
      if (token && !shared.current) release(branch, token)
    }
    function leave() {
      disconnect()
      setActive(false)
      setUncertain(false)
    }
    let checking = 0
    async function verify() {
      const token = connection.current
      if (!token || !grant.current) return false
      const seq = ++checking
      try {
        const result = (await api.post('/table/host/connections', {})) as { active: { grant: string }[] }
        if (connection.current !== token || seq !== checking) return false
        if (!result.active.some((row) => row.grant === grant.current)) {
          leave()
          return false
        }
        setUncertain(false)
        return true
      } catch (error) {
        const status = (error as { status?: number })?.status
        if (connection.current === token && seq === checking) {
          if (status === 401 || status === 403) leave()
          else setUncertain(true)
        }
        return false
      }
    }
    verifyConnection.current = verify
    const heartbeat = window.setInterval(() => {
      if (!document.hidden && !shared.current && connection.current && grant.current) void verify()
    }, 5000)
    window.addEventListener('pagehide', leave)
    const refresh = () => { if (!remote) void verify() }
    const unsubscribe = listenForHostChanges(refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(heartbeat)
      unsubscribe?.()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pagehide', leave)
      disconnect()
    }
  }, [branch, remote])

  async function attach(revision: number, resume = false) {
    const seq = epoch.current
    const info = (remote
      ? await api.post('/table/host/mobile/binding', { branch, revision })
      : await api.post('/table/host/binding', { branch, revision, restore: true, resume })) as HostBinding
    if (seq !== epoch.current) return
    if (info.status === 'sync') return info
    const handle = remote ? info.play_id : info.token
    if (handle && (remote || info.grant) && info.provider) {
      if (connection.current !== handle) window.clearTimeout(expiry.current)
      shared.current = true
      connection.current = handle
      grant.current = info.grant
      setProvider(info.provider)
      setActive(true)
      setUncertain(false)
    } else if (shared.current || !connection.current) {
      connection.current = grant.current = undefined
      setActive(false)
      setUncertain(false)
      if (info.provider) setProvider(info.provider)
    }
    return info
  }

  async function pauseShared() {
    if (remote) return
    const token = connection.current
    if (!token) return
    epoch.current++
    await api.post('/table/host', { action: 'stop', branch, token })
    epoch.current++
    if (token === connection.current) {
      connection.current = grant.current = undefined
      setActive(false)
      setUncertain(false)
      signalHostChange()
    }
  }

  function stop() {
    epoch.current++
    window.clearTimeout(expiry.current)
    const token = connection.current
    connection.current = undefined
    setActive(false)
    setUncertain(false)
    if (token && !remote) release(branch, token)
    shared.current = false
  }

  async function run(s: Session, signal: AbortSignal, turn?: Turn, allowAudio = false, books: string[] = [], pair?: string, replayOnly = false, onSaved?: () => void) {
    if (!savedRevision) throw Error('请重新打开存档。')
    epoch.current++
    const existing = connection.current
    if (remote && !existing) throw Error('请先在电脑端连接主持。')
    const token = existing ?? requestId()
    connection.current = token
    function check() {
      if (signal.aborted || connection.current !== token)
        throw new DOMException('已停止主持', 'AbortError')
    }
    try {
      let persist = false
      if (!existing) {
        shared.current = remember
        grant.current = undefined
        const revision = await savedRevision()
        check()
        const started = (await api.post(
          '/table/host',
          {
            action: takeover ? 'takeover' : 'start',
            branch,
            token,
            revision,
            campaign: campaign?.id,
            campaign_revision: reviewed?.revision,
            allow_audio: allowAudio,
            rule_books: books,
            mcp_pair: pair,
            ...(remember ? { remember: true } : {}),
          },
          { signal }
        )) as { grant: string; shared?: boolean; auto_host?: boolean; campaign?: Session['hostCampaign'] }
        if (takeover || started.shared) signalHostChange()
        setTakeover(false)
        check()
        shared.current = !!started.shared
        grant.current = started.grant
        setProvider(pair ? started.auto_host ? 'auto' : 'mcp' : 'local')
        setUncertain(false)
        window.clearTimeout(expiry.current)
        expiry.current = window.setTimeout(() => {
          if (connection.current === token && !shared.current) stop()
        }, 8 * 3600 * 1000)
        persist = !s.codexHost || !!s.hostEnded || s.hostCampaign?.id !== started.campaign?.id ||
          s.hostCampaign?.revision !== started.campaign?.revision || s.hostCampaign?.name !== started.campaign?.name
        s = {
          ...s,
          hostCampaign: started.campaign ?? undefined,
          hostEnded: undefined,
          hostManual: undefined,
          codexHost: true,
        }
        setActive(true)
      }
      if (turn) {
        const event = requestId()
        s = {
          ...s,
          codexHost: true,
          hostPending: event,
          hostCheck:
            turn.hostKind === 'query' || turn.hostKind === 'recap' ? s.hostCheck : undefined,
          turns: [...s.turns, { ...turn, hostEvent: event }],
        }
        save(s)
      }
      if (!turn && persist) {
        save(s)
        await savedRevision()
        check()
      }
      if (!s.hostPending) return
      const revision = await savedRevision()
      check()
      if (turn) onSaved?.()
      if (shared.current) signalHostChange()
      const action = replayOnly || checked.current === s.hostPending ? 'replay' : 'turn'
      const payload = { action, branch, revision, event: s.hostPending }
      const event = s.hostPending
      const options = { signal, onBoard: (value:unknown)=>{
        check()
        setBoard({event,value:value as LiveBoard|null})
      }, onPreview: action === 'turn' ? (text: string) => {
        check()
        setPreview({ event, text })
      } : undefined }
      const reply = (remote
        ? await api.post('/table/host/mobile/turn', { ...payload, play_id: token }, options)
        : await api.post('/table/host', { ...payload, token, campaign: campaign?.id }, options)) as Reply
      check()
      save(applyHostReply(s, reply), 'confirmed')
      await savedRevision()
      check()
      if (shared.current) signalHostChange()
      const kind = s.turns.at(-1)?.hostKind
      if (kind === 'recap') stop()
      else if (kind !== 'query' && !s.turns.at(-1)?.privateTo) return { event: reply.event, media: reply.media, scene: reply.scene || s.state.scene, cue:reply.cue }
    } catch (e) {
      if (connection.current === token) {
        if (shared.current) {
          connection.current = grant.current = undefined
          setActive(false)
        } else stop()
      }
      if ((e as { status?: number })?.status === 423) {
        setTakeover(true)
        setConfirm(true)
        return
      }
      throw e
    } finally {
      setBoard(current => current?.event === s.hostPending ? undefined : current)
      setPreview(current => current?.event === s.hostPending ? undefined : current)
    }
  }
  return { active, preview, board, provider, pauseShared, attach, uncertain, setUncertain, verify: () => verifyConnection.current(), confirm, setConfirm, run, stop, takeover, setTakeover, inspect, recovery, setRecovery, reviewed }
}
