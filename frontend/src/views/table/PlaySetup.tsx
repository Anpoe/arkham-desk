import { useState } from 'react'
import { LuPlay, LuUserRound, LuPlus } from 'react-icons/lu'
import { uid, fromSheet } from './playHelpers'
import { characters } from '../../api'
import { compatible } from './sheet'
import type { Mode, Module, Session } from './store'
import SheetPicker from './SheetPicker'
import { goldBtn } from '../../components/characters/characterStyles'
export default function Setup({
  m,
  start,
  mode,
}: {
  mode: Mode
  m: Module
  start: (s: Session) => void
}) {
  const slot = () => ({ id: uid(), card: '' })
  const [actors, setActors] = useState(() => [slot(), slot()])
  const [companions, setCompanions] = useState<typeof actors>([])
  const [error, fail] = useState('')
  const [loading, setLoading] = useState(false)
  const [customName, setName] = useState<string>()
  const name = customName ?? (m.title.trim() || '新冒险') + ' · ' + new Date().toLocaleDateString()
  const team = mode === 'party' ? actors : mode === 'solo' ? [actors[0], ...companions] : actors.slice(0, 1)
  const ready = team.every((a) => a.card) && new Set(team.map((a) => a.card)).size === team.length
  async function enter() {
    if (!ready || loading) return
    setLoading(true)
    fail('')
    try {
      const cards = await Promise.all(team.map((a) => characters.get(a.card)))
      if (cards.some((c) => !compatible(m.system, c.schema_ref) || c.schema_missing)) throw Error()
      start({
        id: uid(),
        moduleId: m.id,
        title: name,
        mode,
        turns: [],
        state: {
          actors: cards.map((c) => fromSheet(m.system, c)),
          scene: '序章',
          time: '',
          known: [],
          goals: [],
        },
      })
    } catch {
      fail('无法读取所选角色卡，请重新选择后再进入跑团。')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="pt-stack">
      <label className="lb-field">
        存档名称
        <input aria-label="存档名称" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {team.map((a, i) => {
        return (
          <section key={a.id} className="pt-card lb-person">
            <div className="pt-row">
              <LuUserRound size={17} />
              <strong style={{ marginRight: 'auto' }}>
                {i ? '队友 ' + i : mode === 'assist' ? '主持人' : '我的角色'}
              </strong>
              <SheetPicker
                value={a.card}
                system={m.system}
                disabled={loading}
                exclude={team.filter((x) => x !== a).map((x) => x.card)}
                change={(card) => {
                  fail('')
                  const update = i && mode === 'solo' ? setCompanions : setActors
                  update((prev) => prev.map((x) => (x.id === a.id ? { ...x, card } : x)))
                }}
              />
              {(i > 1 || (i > 0 && mode === 'solo')) && (
                <button disabled={loading} onClick={() => mode === 'solo'
                  ? setCompanions(companions.filter(x => x !== a))
                  : setActors(actors.filter((x) => x !== a))}>
                  移除
                </button>
              )}
            </div>
          </section>
        )
      })}
      {mode !== 'assist' && (
        <button disabled={loading} onClick={() => mode === 'solo'
          ? setCompanions([...companions, slot()]) : setActors([...actors, slot()])}
          title={mode === 'solo' ? '连接 AI 主持后可与队友交谈、分工、检定和战斗' : undefined}>
          <LuPlus size={15} />
          添加队友
        </button>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="lb-notice">
        发送行动或询问时，相关模组内容、绑定的角色卡数据与对话会发给配置的模型服务。
      </div>

      <div className="pt-row">
        <button
          style={goldBtn}
          disabled={!m.title.trim() || loading || !name.trim() || !ready}
          onClick={() => void enter()}
        >
          <LuPlay size={15} />
          进入跑团
        </button>
      </div>
    </div>
  )
}
