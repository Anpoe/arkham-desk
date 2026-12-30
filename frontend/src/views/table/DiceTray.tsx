import { useRef, useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LuDices, LuPalette, LuArrowLeft, LuUndo2, LuX } from 'react-icons/lu'
import { goldBtn } from '../../components/characters/characterStyles'
import type { HostCheck, System } from './store'
import { throwDice, type Check, type Die } from './tableDice'
import Preview from './DiePreview'
import PhysicsCast from './PhysicsCast'
import Cast from './DiceCast'

function readPref(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* ignore storage quota / privacy mode errors */
  }
}

export default function DiceTray({
  checks,
  system,
  busy,
  record,
  onOpen,
  requested,
  rollerName,
  onCheck,
  onDecline,
}: {
  onDecline?: () => void
  requested?: HostCheck
  rollerName?: string
  onCheck?: (text: string, dice: number[]) => void
  system: System
  checks: { id: string; name: string; value: number }[]
  busy: boolean
  record: (text: string) => void
  onOpen?: () => void
}) {
  const [settings, showSettings] = useState(false)
  const [skin, setSkin] = useState(() => readPref('pt-die-skin', 'ore') !== 'classic')
  const [physics, setPhysics] = useState(() => readPref('pt-die-motion', 'physics') !== 'simple')
  useEffect(() => {
    writePref('pt-die-skin', skin ? 'ore' : 'classic')
    writePref('pt-die-motion', physics ? 'physics' : 'simple')
  }, [skin, physics])
  const coc = system === 'coc',
    main = coc ? 100 : 20
  const [mode, setMode] = useState<Check>('自由投掷'),
    free = mode === '自由投掷'
  const [pool, setPool] = useState<number[]>([]),
    [cast, setCast] = useState<Die[]>([])
  const [edge, setEdge] = useState(0),
    [difficulty, setDifficulty] = useState(1)
  const [skillId, setSkillId] = useState('')
  const skill = mode === '技能检定' ? checks.find((item) => item.id === skillId) : undefined
  const needsSkill = mode === '技能检定' && !skill
  const [target, setTarget] = useState('15'),
    [mod, setMod] = useState('0')
  const anchor = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!cast.length) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const timer = setTimeout(() => setCast([]), reduced ? 900 : physics ? 4150 : 3300)
    return () => clearTimeout(timer)
  }, [cast, physics])
  useEffect(() => {
    function place() {
      const box = anchor.current!.getBoundingClientRect(),
        el = panel.current!
      const width = el.offsetWidth || Math.min(354, innerWidth - 16)
      el.style.left = Math.max(8, Math.min(innerWidth - width - 8, box.right - width / 2)) + 'px'
      el.style.bottom = innerHeight - box.top + 6 + 'px'
      el.style.maxHeight = Math.max(100, box.top - 16) + 'px'
    }
    window.addEventListener('resize', place)
    const el = panel.current!
    function opening(e: Event) {
      if ((e as ToggleEvent).newState === 'open') {
        showSettings(false)
        onOpen?.()
        place()
      }
    }
    el.addEventListener('beforetoggle', opening)
    el.addEventListener('toggle', place)
    return () => {
      window.removeEventListener('resize', place)
      el.removeEventListener('toggle', place)
      el.removeEventListener('beforetoggle', opening)
    }
  }, [onOpen])
  const chosen = free && pool.length ? pool : [main]
  const sizes = free ? [main, ...[4, 6, 8, 10, 12, 20, 100].filter((n) => n !== main)] : [main]
  const label = free
    ? [...new Set(chosen)].map((n) => chosen.filter((v) => v === n).length + 'D' + n).join(' + ')
    : coc
      ? 'D100'
      : edge
        ? '2D20'
        : 'D20'
  const id = 'pt-dice-tray'
  return (
    <>
      {requested && onCheck && (
        <div className="pt-row pt-host-check">
          <button
            style={goldBtn}
            disabled={busy || !!cast.length}
            title={requested.modifier !== undefined
              ? `D20 · 调整值 ${requested.modifier} · ${requested.mode === '攻击' ? 'AC' : 'DC'} ${requested.target}`
              : `目标 ${Math.floor(requested.target / requested.difficulty)} · D100`}
            onClick={() => {
              const result = throwDice(
                requested.modifier !== undefined ? [20] : [100],
                requested.modifier !== undefined ? (requested.mode ?? '属性检定') : '技能检定',
                requested.target,
                requested.modifier ?? 0,
                requested.edge ?? 0,
                requested.difficulty
              )
              onCheck(`${requested.skill} · ${result.text}`, result.dice.map((die) => die.value))
              setCast(result.dice)
            }}
          >
            <LuDices />
            {rollerName && rollerName + " · "}
            {!!requested.edge &&
              (requested.modifier !== undefined
                ? requested.edge > 0 ? '优势 · ' : '劣势 · '
                : (requested.edge > 0 ? '奖励' : '惩罚') + Math.abs(requested.edge) + ' · ')}
            {requested.modifier !== undefined
              ? `${requested.mode ? requested.mode + ' · ' : ''}${requested.skill} ${requested.modifier >= 0 ? '+' : ''}${requested.modifier} · ${requested.mode === '攻击' ? 'AC' : 'DC'} ${requested.target}`
              : `${{ 1: '普通', 2: '困难', 5: '极难' }[requested.difficulty]} · ${requested.skill} ${Math.floor(requested.target / requested.difficulty)}`}
          </button>
          <button disabled={busy} onClick={onDecline}>
            放弃检定
          </button>
        </div>
      )}
      <button ref={anchor} disabled={busy || !!cast.length} popoverTarget={id}>
        <LuDices />
        骰子
      </button>
      {createPortal(
        <div
          ref={panel}
          id={id}
          className="pt-root pt-card pt-dice"
          popover="auto"
          role="dialog"
          aria-modal="false"
          aria-label="选择骰子"
          onKeyDown={(e) => e.stopPropagation()}
        >
          <div className="pt-row">
            {settings ? (
              <b>骰子皮肤</b>
            ) : (
              <select
                aria-label="投掷方式"
                value={mode}
                onChange={(e) => setMode(e.target.value as Check)}
              >
                {['自由投掷', ...(coc ? ['技能检定'] : ['属性检定', '豁免', '攻击'])].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            )}
            <button
              aria-label={settings ? '返回骰盘' : '更换皮肤'}
              title={settings ? '返回骰盘' : '更换皮肤'}
              onClick={() => showSettings(!settings)}
            >
              {settings ? <LuArrowLeft /> : <LuPalette />}
            </button>
            <button
              type="button"
              aria-label="关闭骰盘"
              title="关闭骰盘"
              onClick={() => panel.current?.hidePopover()}
            >
              <LuX />
            </button>
          </div>
          {settings ? (
            <div className="pt-stack fade-in">
              <div className="pt-skins">
                {[true, false].map((ore) => (
                  <button
                    key={String(ore)}
                    aria-pressed={skin === ore}
                    onClick={() => setSkin(ore)}
                  >
                    <span>
                      <Preview n={20} skin={ore} />
                      <Preview n={6} skin={ore} />
                    </span>
                    {ore ? '黑曜星脉' : '经典鎏金'}
                  </button>
                ))}
              </div>
              <b>投掷动画</b>
              <div className="pt-skins">
                {[true, false].map((real) => (
                  <button
                    key={String(real)}
                    aria-pressed={physics === real}
                    onClick={() => setPhysics(real)}
                  >
                    {real ? '物理滚动' : '简洁弹跳'}
                  </button>
                ))}
              </div>
              <button style={goldBtn} onClick={() => showSettings(false)}>
                完成
              </button>
            </div>
          ) : (
            <form
              className="pt-stack"
              onSubmit={(e) => {
                e.preventDefault()
                if (busy || cast.length || needsSkill) return
                const result = throwDice(
                  chosen,
                  mode,
                  skill?.value ?? +target,
                  coc && !free ? 0 : +mod,
                  edge,
                  difficulty
                )
                record(skill ? `${skill.name} · ${result.text}` : result.text)
                setCast(result.dice)
                panel.current?.hidePopover()
              }}
            >
              <div className="pt-dice-grid">
                {sizes.map((n) => {
                  const count = pool.filter((x) => x === n).length
                  const die = (
                    <>
                      <Preview skin={skin} n={n} />D{n}
                    </>
                  )
                  return free ? (
                    <button
                      type="button"
                      key={n}
                      aria-label={'添加 D' + n}
                      aria-pressed={!!count}
                      disabled={pool.length >= 8}
                      onClick={() => setPool([...pool, n])}
                    >
                      {die}
                      {!!count && <strong>×{count}</strong>}
                    </button>
                  ) : (
                    <b key={n}>{die}</b>
                  )
                })}
                {free ? (
                  <button
                    type="button"
                    disabled={!pool.length}
                    onClick={() => setPool(pool.slice(0, -1))}
                  >
                    <LuUndo2 />
                    撤销
                  </button>
                ) : (
                  <select
                    aria-label="掷骰条件"
                    value={edge}
                    onChange={(e) => setEdge(+e.target.value)}
                  >
                    {(coc ? [0, 1, 2, -1, -2] : [0, 1, -1]).map((i) => (
                      <option key={i} value={i}>
                        {!i
                          ? '正常'
                          : coc
                            ? (i > 0 ? '奖励骰 ×' : '惩罚骰 ×') + Math.abs(i)
                            : i > 0
                              ? '优势'
                              : '劣势'}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="pt-dice-fields">
                {coc && !free ? (
                  <label>
                    技能
                    <select
                      required
                      disabled={!checks.length}
                      value={skill?.id ?? ''}
                      onChange={(e) => setSkillId(e.target.value)}
                    >
                      <option value="" disabled>
                        {checks.length ? '选择技能' : '暂无技能，请在队伍中关联角色卡'}
                      </option>
                      {checks.map(({ id, name, value }) => (
                        <option key={id} value={id}>
                          {name} · {value}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  !free && (
                    <label>
                      {mode === '攻击' ? 'AC' : 'DC'}
                      <input
                        type="number"
                        required
                        min={0}
                        max={999}
                        value={target}
                        onChange={(e) => setTarget(e.target.value)}
                      />
                    </label>
                  )
                )}
                {coc && !free ? (
                  <label>
                    难度
                    <select value={difficulty} onChange={(e) => setDifficulty(+e.target.value)}>
                      <option value="1">普通</option>
                      <option value="2">困难</option>
                      <option value="5">极难</option>
                    </select>
                  </label>
                ) : (
                  <label>
                    调整值
                    <input
                      type="number"
                      min="-999"
                      max="999"
                      value={mod}
                      onChange={(e) => setMod(e.target.value)}
                    />
                  </label>
                )}
                {free && (
                  <button type="button" disabled={!pool.length} onClick={() => setPool([])}>
                    清空
                  </button>
                )}
              </div>
              <div className="pt-row">
                <b aria-live="polite">{label}</b>
                <button style={goldBtn} disabled={busy || needsSkill}>
                  <LuDices />
                  开始投掷
                </button>
              </div>
            </form>
          )}
        </div>,
        document.body
      )}
      {!!cast.length &&
        (physics ? <PhysicsCast dice={cast} skin={skin} /> : <Cast dice={cast} skin={skin} />)}
    </>
  )
}
