import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { LuArrowLeft, LuCheck, LuDices, LuCircleAlert } from 'react-icons/lu'
import TableArt from './TableArt'
import { Link } from 'react-router-dom'
import api from '../../api/client'
import { characters } from '../../api'
import { ghostBtn } from '../../components/characters/characterStyles'
import { compatible } from './sheet'
import { fromSheet } from './playHelpers'
import { useTable, type Session, type Table } from './store'

import { stages } from './deskStages'
type Phase = keyof typeof stages

type Plan = {
  phase?: Phase
  detail?: string
  draft?: string
  auto_host?: boolean
  pending?: string | null
  resume?: boolean
  prepared?: boolean
  revision?: number
  count?: number
  module: string
  title: string
  branch: string
  opening?: string
  cards: { id: string; name: string; schema_ref: string }[]
}
export type DeskGrant = { branch: string; pair: string; opening?: string; draft?: string; automatic?: boolean; pending?: string | null }

function resumeSession(table: Table, plan: Plan) {
  const module = table.modules.find((m) => m.id === plan.module)
  const existing = table.sessions.find((s) => s.id === plan.branch)
  if (!module || !existing || existing.moduleId !== module.id || existing.mode !== 'solo' ||
    !!module.prepared !== !!plan.prepared || !!existing.prepared !== !!plan.prepared ||
    existing.turns.length !== plan.count || (existing.hostPending ?? null) !== (plan.pending ?? null) ||
    existing.hostCampaign || existing.state.actors.length !== plan.cards.length ||
    !existing.state.actors.every((a, i) => a.link?.id === plan.cards[i].id))
    throw Error('模组或存档已变化，请重新连接。')
  return existing
}

export default function DeskLaunch({ ticket, enter, paired }: {
  paired?: boolean
  ticket: string
  enter: (game: Session, grant: DeskGrant) => void
}) {
  const table = useTable()
  const [error, fail] = useState('')
  const [resume, setResume] = useState<{ plan: Plan; pair: string }>()
  const [progress, update] = useState<{phase: Phase; detail?: string}>({ phase: 'connect' })
  const connection = useRef<string | undefined>(undefined)
  const { phase, detail } = progress
  const workspace = phase === 'workspace' || phase === 'workspace_done'
  const waiting = ['workspace_done', 'ready', 'searched', 'created'].includes(phase)
  const failed = !!error || phase === 'problem'
  const step = phase === 'workspace_done' ? 2 : phase === 'connect' ? 0 : ['saving', 'resume'].includes(phase) ? 2 : 1
  const cancel = () => {
    if (connection.current)
      void api.post('/table/host/desk', { pair: connection.current, cancel: true }).catch(() => {})
  }
  const current = useEffectEvent(() => table)
  const open = useEffectEvent(enter)
  const resumeExisting = useEffectEvent(({ plan, pair }: NonNullable<typeof resume>) => {
    try {
      const existing = resumeSession(table, plan)
      enter(existing, { branch: existing.id, pair, pending: plan.pending, draft: plan.draft, automatic: plan.auto_host })
    } catch (e) {
      fail(e instanceof Error ? e.message : '存档同步失败，请重新连接。')
      void api.post('/table/host/desk', { pair, failed: true }).catch(() => {})
    }
  })
  // The prep service may have created the branch while this page was waiting.
  // Wait for the refreshed outlet context before selecting the original session.
  useEffect(() => {
    if (resume) resumeExisting(resume)
  }, [resume])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let pair: string | undefined
    const post = (body: object) => api.post('/table/host/desk', body, { signal })
    async function connect() {
      // StrictMode may dispose of the first mount before it owns the single-use ticket.
      await Promise.resolve()
      if (signal.aborted) return
      const { savedRevision } = current()
      if (!savedRevision || current().syncBlocked) throw Error('请先完成存档同步。')
      await savedRevision()
      if (signal.aborted) return
      pair = paired ? ticket : ((await post({ ticket })) as { pair: string }).pair
      if (signal.aborted) return
      connection.current = pair
      update({ phase: 'ready' })
      while (!signal.aborted) {
        const plan = (await post({ pair })) as Plan & { status: string }
        if (signal.aborted) return
        if (plan.status === 'waiting') {
          update({ phase: plan.phase ?? 'ready', detail: plan.detail })
          continue
        }
        update({ phase: plan.resume ? 'resume' : 'loading', detail: plan.title })
        if (plan.resume) {
          if (plan.prepared) {
            const { refreshSaved } = current()
            if (!refreshSaved || plan.revision === undefined) throw Error('请先同步备团存档。')
            await refreshSaved(plan.revision)
            if (signal.aborted) return
            if (await savedRevision() !== plan.revision) throw Error('存档已变化，请重新连接。')
          }
          if (!signal.aborted) setResume({ plan, pair })
          return
        }
        const m = current().modules.find((x) => x.id === plan.module)
        const existing = current().sessions.find((s) => s.id === plan.branch)
        if (!m || existing || m.prepared)
          throw Error('模组或存档已变化，请重新连接。')
        const cards = await Promise.all(plan.cards.map((row) => characters.get(row.id)))
        if (signal.aborted) return
        if (cards.some((card, i) => card.schema_missing || !compatible(m.system, card.schema_ref) ||
          card.id !== plan.cards[i].id || card.schema_ref !== plan.cards[i].schema_ref ||
          card.name !== plan.cards[i].name)) throw Error('角色卡已变化，请重新开团。')
        const game: Session = {
          id: plan.branch, moduleId: m.id, title: plan.title, mode: 'solo', codexHost: true, turns: [],
          state: { actors: cards.map((c) => fromSheet(m.system, c)), scene: '序章', time: '', known: [], goals: [] },
        }
        update({ phase: 'saving', detail: plan.title })
        current().saveSession(game)
        await savedRevision()
        if (!signal.aborted) open(game, { branch: game.id, pair, opening: plan.opening, automatic: plan.auto_host })
        return
      }
    }
    void connect().catch((e) => {
      if (signal.aborted) return
      fail(e instanceof Error ? e.message : '开团失败，请重新连接。')
      if (pair) void post({ pair, failed: true }).catch(() => {})
    })
    return () => controller.abort()
  }, [ticket, paired])
  return (
    <div className="pt-root fade-in lobby desk-launch">
      <div className="lb-wrap">
        <header className="lb-row">
          <h1><LuDices aria-hidden="true" />{workspace ? "工作台" : "AI 带团"}</h1>
          <Link to="/play" replace style={ghostBtn} onClick={cancel}>
            <LuArrowLeft size={16} aria-hidden="true" />返回大厅
          </Link>
        </header>
        <section className="lb-hero" aria-label="开团进度">
          <TableArt className="lb-art" />
          <div className="lb-lead">
            <span className="lb-eyebrow">MCP · 本机工作台</span>
            <div role={failed ? 'alert' : 'status'} aria-atomic="true">
              <h2 className="fade-in" key={phase}>{error ? '连接中断' : stages[phase]}</h2>
              {(error || detail) && <p>{error || detail}</p>}
            </div>
          </div>
          <ol>
            {(workspace ? ['已连接', '处理指令', '等待指令'] : ['连接主持', '核对队伍', '进入跑团桌']).map((label, i) => (
              <li key={label} aria-current={step === i ? 'step' : undefined}
                className={i <= step ? 'reached' : undefined}>
                {i < step ? <LuCheck aria-label="已完成" /> :
                  i === step && failed ? <LuCircleAlert aria-label="异常" /> :
                  i === step && !waiting ? <span className="table-spin" aria-hidden="true" /> :
                  <span aria-hidden="true">{i + 1}</span>}
                {label}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
