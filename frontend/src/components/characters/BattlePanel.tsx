import { resources, resourceKey } from './battleResources'
export { resources } from './battleResources'
import { spellProfile, canCast } from './spellPreparation'
import { CombatFocus } from './CombatFocus'
import { gearSpells, setGearFocus, summonLine, type Summon } from './gearSpells'
import Pips from './Pips'
import { LuMoon, LuFlag } from 'react-icons/lu'
import CharacterDialog from './CharacterDialog'
import { content } from '../../api'
import DetailText from './DetailText'
import { useState, useEffect } from 'react'
import { LuMinus, LuPlus, LuX, LuPencil, LuChevronRight } from 'react-icons/lu'
import ContentBrowser, { type ContentBrowserProps, type ContentRefValue } from './ContentBrowser'
import { entryRow } from './entryRows'
import { fieldInput, ghostBtn } from './characterStyles'
import type { SheetDocument } from './LayoutRenderer'
import './battle.css'

type Values = Record<string, unknown>
type Resource = { name: string; used: number; cap?: number }
type Effect = Summon & {
  summon_hp?: number
  description?: string
  name: string
  caster: string
  duration: string
  temporary: boolean
  attack?: number
  ac?: number
}
type Props = {
  data: Values
  sheet: Values
  entries: Values
  schema: SheetDocument
  mobileCombat?: boolean
  spells: boolean
  change?: (name: string, value: unknown) => void
}
const compactButton = { ...ghostBtn, padding: '5px 8px' }
const signed = (n: number) => (n > 0 ? '+' + n : String(n))
const mage = /^(法师护甲|法术护甲|Mage Armor)$/i

function SpellDescription({ effect, schemaId }: { effect: Effect; schemaId: string }) {
  const [text, setText] = useState(effect.description)
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (effect.description || !effect.name) return
    let cancelled = false
    setError(false)
    content
      .browse(schemaId, 'spell', { search: effect.name, page: 1 })
      .then((result) => {
        const match = result.entries?.find((entry) => entry.name === effect.name)
        if (!cancelled) setText(String(match?.data?.description || ''))
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [effect.name, effect.description, schemaId, attempt])
  if (error)
    return (
      <button style={compactButton} onClick={() => retry(attempt + 1)}>
        描述加载失败，重试
      </button>
    )
  if (!text)
    return (
      <div className="effect-detail-card">
        <span className="effect-status-text">
          {text == null && effect.name ? '正在读取描述…' : '暂无法术描述'}
        </span>
      </div>
    )
  const notes: string[] = []
  const prose = text
    .split(/\r?\n/)
    .filter((line) => {
      if (!/^(出处|翻译)[ \t\u3000]+/.test(line)) return true
      notes.push(line)
      return false
    })
    .join('\n')
    .trim()
  return (
    <div className="effect-detail-card">
      {prose && (
        <div className="effect-prose">
          <DetailText schemaId={schemaId} ownName={effect.name} body={prose} />
        </div>
      )}
      {notes.length > 0 && (
        <details className="effect-notes">
          <summary>出处</summary>
          <div className="effect-notes-list">
            {notes.map((note, i) => (
              <div key={i}>{note}</div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

export default function BattlePanel({
  data,
  sheet,
  entries,
  schema,
  spells,
  change,
  mobileCombat = false,
}: Props) {
  const [reading, setReading] = useState<number>()
  const [editing, setEditing] = useState<number>()
  const [clearAll, setClearAll] = useState(false)
  const [confirm, setConfirm] = useState<'end' | 'rest'>()
  const rest = confirm === 'rest'
  const [restoreCustom, setRestoreCustom] = useState(false)
  const [query, setQuery] = useState('')
  const [picker, setPicker] = useState('')
  const effects = (data.battle_effects || []) as Effect[]
  const stored = (data.battle_resources || []) as Resource[]
  const known = (data.spells || []) as ContentRefValue[]
  const { requiresPreparation } = spellProfile(schema.id ?? '', sheet, entries)
  const ownSpells = known
    .filter((row) => !requiresPreparation || canCast(row, entries))
    .map((row) => entryRow(null, row, sheet, entries))
    .filter((row) => row?.name)
  const auto = resources(sheet, entries)
  const labels = new Map(auto.map(([name]) => [resourceKey(name), name]))
  const saved = stored.map((row) => {
    const name = row.cap == null && labels.get(resourceKey(row.name))
    return name && name !== row.name ? { ...row, name } : row
  })
  const granted = gearSpells(data, entries)
  const save = (next: Effect[]) => change?.('battle_effects', next)
  function add(name: string, caster: string, duration = '', description = '', summon?: Summon) {
    setReading(undefined)
    setEditing(name ? undefined : effects.length)
    save([
      ...effects,
      {
        name,
        caster,
        duration,
        description,
        ...summon,
        summon_hp: summon?.item_spell_hp ? Number(summon.item_spell_hp) : undefined,
        temporary: !mage.test(name) && !/(小时|天|日|hour|day)/i.test(duration),
        ac: name === '护盾术' ? 5 : name === '信仰之盾' ? 2 : undefined,
      },
    ])
  }
  const baseMaxHp = Number(sheet.hp_max)
  const tempMaxDelta =
    data.hp_max_temp == null || data.hp_max_temp === '' ? 0 : Number(data.hp_max_temp)
  const maxHp =
    Number.isFinite(baseMaxHp) && Number.isFinite(tempMaxDelta)
      ? Math.max(0, baseMaxHp + tempMaxDelta)
      : Number.isFinite(baseMaxHp)
        ? baseMaxHp
        : 0
  const spent = String(data.hit_dice_spent ?? '').trim()
  const dice = /^(\d+)(d\d+)?$/i.exec(spent)
  const recovery = Math.max(1, Math.floor(Number(sheet.level || 1) / 2))
  const remaining = dice ? Math.max(0, Number(dice[1]) - recovery) : 0
  const manualDice =
    !!spent && !sheet.cn_revised && (!dice || String(sheet.hit_dice ?? '').includes('+'))
  function longRest() {
    if (maxHp > 0 && Number.isFinite(maxHp)) change?.('hp_current', maxHp)
    if (data.hp_temp) change?.('hp_temp', 0)
    if (spent && !manualDice)
      change?.(
        'hit_dice_spent',
        sheet.cn_revised || !remaining ? '' : String(remaining) + (dice?.[2] ?? '')
      )
    for (const rank of ['pact_slots', ...Array.from({ length: 9 }, (_, i) => 'slots_' + (i + 1))]) {
      if (data[rank + '_used']) change?.(rank + '_used', 0)
    }
    if (saved.length)
      change?.(
        'battle_resources',
        saved.map((r) => (r.cap == null || restoreCustom ? { ...r, used: 0 } : r))
      )
  }
  function end() {
    setEditing(undefined)
    setReading(undefined)
    save(clearAll ? [] : effects.filter((e) => !e.temporary))
    if (change) setGearFocus(data, change)
    if (known.some((row) => row._per?.concentrating))
      change?.(
        'spells',
        known.map((row) =>
          row._per?.concentrating ? { ...row, _per: { ...row._per, concentrating: false } } : row
        )
      )
    for (const result of ['success', 'failure'])
      for (const n of [1, 2, 3]) {
        const key = 'death_' + result + '_' + n
        if (data[key]) change?.(key, false)
      }
  }
  function counter(r: Resource, cap: number, custom = false) {
    const update = (patch: Partial<Resource>) =>
      change?.(
        'battle_resources',
        saved.includes(r)
          ? saved.map((x) => (x === r ? { ...r, ...patch } : x))
          : [...saved, { ...r, ...patch }]
      )
    const usePips = mobileCombat && !custom && cap > 0 && cap <= 20
    if (usePips)
      return (
        <div
          className="point-track"
          key={r.name}
          title="勾选表示已消耗"
          role="group"
          aria-label={r.name + '，勾选表示已消耗'}
        >
          <strong>{r.name}</strong>
          <Pips
            count={cap}
            used={r.used}
            label={r.name + '已用'}
            disabled={!change}
            onChange={(used) => update({ used })}
          />
          <output aria-label={r.name + '剩余'}>
            {Math.max(0, cap - r.used)} / {cap}
          </output>
        </div>
      )
    const current = Math.max(0, cap - r.used)
    if (mobileCombat && custom)
      return (
        <div className="point-track custom-point-track" key={'custom' + saved.indexOf(r)}>
          <div className="custom-resource-head">
            <input
              aria-label="资源名称"
              style={fieldInput}
              value={r.name}
              placeholder="资源名称"
              disabled={!change}
              onChange={(e) =>
                change?.(
                  'battle_resources',
                  saved.map((x) => (x === r ? { ...r, name: e.target.value } : x))
                )
              }
            />
            <input
              aria-label="资源上限"
              title="资源上限"
              style={{ ...fieldInput, maxWidth: 64 }}
              type="number"
              min={0}
              value={cap || ''}
              disabled={!change}
              onChange={(e) =>
                change?.(
                  'battle_resources',
                  saved.map((x) => (x === r ? { ...r, cap: Math.max(0, +e.target.value) } : x))
                )
              }
            />
            {change && (
              <button
                style={compactButton}
                aria-label="删除资源"
                onClick={() =>
                  change(
                    'battle_resources',
                    saved.filter((x) => x !== r)
                  )
                }
              >
                <LuX />
              </button>
            )}
          </div>
          {cap > 0 && cap <= 20 ? (
            <div className="custom-resource-pips">
              <Pips
                count={cap}
                used={r.used}
                label={(r.name || '自定义资源') + '已用'}
                disabled={!change}
                onChange={(used) => update({ used })}
              />
              <output aria-label={(r.name || '自定义资源') + '剩余'}>
                {current} / {cap}
              </output>
            </div>
          ) : (
            <div className="custom-resource-pips">
              <button
                style={compactButton}
                disabled={!change || !current}
                aria-label={'消耗' + (r.name || '自定义资源')}
                onClick={() => update({ used: r.used + 1 })}
              >
                <LuMinus />
              </button>
              <output aria-label={(r.name || '自定义资源') + '剩余'}>
                {current} / {cap}
              </output>
              <button
                style={compactButton}
                disabled={!change || !r.used}
                aria-label={'恢复' + (r.name || '自定义资源')}
                onClick={() => update({ used: Math.max(0, cap - current - 1) })}
              >
                <LuPlus />
              </button>
            </div>
          )}
        </div>
      )
    return (
      <div
        className={custom ? 'battle-line custom-resource' : 'battle-line'}
        key={custom ? 'custom' + saved.indexOf(r) : r.name}
      >
        {custom ? (
          <>
            <input
              aria-label="资源名称"
              style={fieldInput}
              value={r.name}
              placeholder="资源名称"
              disabled={!change}
              onChange={(e) =>
                change?.(
                  'battle_resources',
                  saved.map((x) => (x === r ? { ...r, name: e.target.value } : x))
                )
              }
            />
            <input
              aria-label="资源上限"
              title="资源上限"
              style={{ ...fieldInput, maxWidth: 66 }}
              type="number"
              min={0}
              value={cap || ''}
              disabled={!change}
              onChange={(e) =>
                change?.(
                  'battle_resources',
                  saved.map((x) => (x === r ? { ...r, cap: Math.max(0, +e.target.value) } : x))
                )
              }
            />
          </>
        ) : (
          <strong>{r.name}</strong>
        )}
        <button
          style={compactButton}
          disabled={!change || !current}
          aria-label={'消耗' + r.name}
          onClick={() => update({ used: r.used + 1 })}
        >
          <LuMinus />
        </button>
        <output aria-label={r.name + '剩余'}>
          {current} / {cap}
        </output>
        <button
          style={compactButton}
          disabled={!change || !r.used}
          aria-label={'恢复' + r.name}
          onClick={() => update({ used: Math.max(0, cap - current - 1) })}
        >
          <LuPlus />
        </button>
        {custom && change && (
          <button
            style={compactButton}
            aria-label="删除资源"
            onClick={() =>
              change(
                'battle_resources',
                saved.filter((x) => x !== r)
              )
            }
          >
            <LuX />
          </button>
        )}
      </div>
    )
  }
  const addResource = change && (
    <button
      type="button"
      style={compactButton}
      onClick={() => change('battle_resources', [...saved, { name: '', used: 0, cap: 1 }])}
    >
      {!mobileCombat && <LuPlus />}
      添加资源
    </button>
  )
  const controls = !spells && (
    <>
      <div className="battle-counters">
        {auto.map(([name, cap]) =>
          counter(saved.find((r) => r.name === name && r.cap == null) ?? { name, used: 0 }, cap)
        )}
        {saved.filter((r) => r.cap != null).map((r) => counter(r, r.cap!, true))}
      </div>
      {!mobileCombat && (
        <div className="battle-line mount-line">
          <label>
            坐骑
            <input
              style={fieldInput}
              value={String(data.mount ?? '')}
              disabled={!change}
              onChange={(e) => change?.('mount', e.target.value)}
            />
          </label>
          {addResource}
        </div>
      )}
    </>
  )
  const desktopCombat = !spells && !mobileCombat
  return (
    <>
      <section
        className={desktopCombat ? 'battle-panel box combat-desktop' : 'battle-panel box'}
        aria-label={spells ? '法术效果' : '战斗状态'}
      >
        <div className={desktopCombat ? 'battle-line battle-head' : 'battle-line'}>
          <strong>{spells ? '法术效果' : '战斗状态'}</strong>
          {!spells && (
            <CombatFocus
              schema={schema.id ?? ''}
              sheet={sheet}
              source={entries}
              saved={known}
              change={change}
            />
          )}
          {desktopCombat && change && (
            <div className="battle-head-actions">
              <button
                className="add-condition"
                type="button"
                style={compactButton}
                onClick={() => add('', '自身')}
              >
                <LuPlus />
                添加状态
              </button>
              <button
                className="end-combat"
                type="button"
                style={compactButton}
                onClick={() => {
                  setClearAll(false)
                  setConfirm('end')
                }}
              >
                <LuFlag />
                结束战斗
              </button>
              <button
                className="long-rest"
                type="button"
                style={compactButton}
                onClick={() => {
                  setClearAll(false)
                  setRestoreCustom(false)
                  setConfirm('rest')
                }}
              >
                <LuMoon />
                长休
              </button>
            </div>
          )}
          {change && (
            <>
              {spells ? (
                <>
                  {ownSpells.length > 0 || requiresPreparation ? (
                    <select
                      className="known-effect"
                      disabled={!ownSpells.length}
                      style={fieldInput}
                      aria-label="自己施法"
                      value=""
                      onChange={(e) => {
                        if (e.target.value === 'catalog') {
                          setPicker('自身')
                          return
                        }
                        const row = ownSpells[Number(e.target.value)]
                        if (row)
                          add(
                            String(row.name),
                            '自身',
                            String(row.duration ?? ''),
                            String(row.description ?? '')
                          )
                      }}
                    >
                      <option disabled value="">
                        自己施法
                      </option>
                      {!requiresPreparation && <option value="catalog">从法术库选择…</option>}
                      {ownSpells.map((row, i) => (
                        <option key={i} value={i}>
                          {String(row?.name)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <button style={compactButton} onClick={() => setPicker('自身')}>
                      自己施法
                    </button>
                  )}
                  <button style={compactButton} onClick={() => setPicker('队友')}>
                    队友施法
                  </button>
                </>
              ) : null}
            </>
          )}
        </div>
        {!mobileCombat &&
          granted.map((g, i) => (
            <div className="battle-line" key={i}>
              {g.gearSource} · {g.name}
              {change && (
                <button
                  style={compactButton}
                  onClick={() => add(g.name, g.gearSource, g.duration, g.description, g.summon)}
                >
                  记录施法
                </button>
              )}
            </div>
          ))}
        {effects.map((effect, i) => {
          const update = (patch: Partial<Effect>) =>
            save(effects.map((e, j) => (i === j ? { ...e, ...patch } : e)))
          const open = editing === i || reading === i
          return (
            <div className="effect-row" key={i}>
              <div className="battle-line">
                <button
                  className="effect-toggle"
                  style={{ ...compactButton, flex: 1, whiteSpace: 'normal', textAlign: 'left' }}
                  title={
                    mage.test(effect.name) ? '未穿甲时，护甲等级为 13 + 敏捷调整值' : undefined
                  }
                  aria-expanded={open}
                  onClick={() => {
                    setEditing(undefined)
                    setReading(reading === i ? undefined : i)
                  }}
                >
                  <span className="effect-chevron" aria-hidden="true">
                    <LuChevronRight size={14} />
                  </span>
                  <span className="effect-summary">
                    <span className="effect-name">{effect.name || '新状态'}</span>
                    {(() => {
                      const meta = [
                        effect.caster === '自身' ? '' : effect.caster,
                        effect.duration,
                        mage.test(effect.name)
                          ? sheet.cn_mage_armor
                            ? 'AC 13 + 敏捷'
                            : '穿甲时无效'
                          : '',
                        effect.ac ? 'AC ' + signed(effect.ac) : '',
                        effect.attack ? '攻击 ' + signed(effect.attack) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                      return meta ? <span className="effect-meta">{' · ' + meta}</span> : null
                    })()}
                  </span>
                </button>
                {change && (
                  <button
                    style={compactButton}
                    aria-label={'编辑' + effect.name}
                    aria-pressed={editing === i}
                    onClick={() => {
                      setReading(undefined)
                      setEditing(editing === i ? undefined : i)
                    }}
                  >
                    <LuPencil />
                  </button>
                )}
                {change && (
                  <button
                    style={compactButton}
                    aria-label={'移除' + effect.name}
                    onClick={() => {
                      setEditing(undefined)
                      setReading(undefined)
                      save(effects.filter((_, j) => j !== i))
                    }}
                  >
                    <LuX />
                  </button>
                )}
              </div>
              <div className="effect-fold" inert={!open}>
                <div>
                  {reading === i ? (
                    <div className="effect-description">
                      <SpellDescription key={effect.name} schemaId={schema.id!} effect={effect} />
                    </div>
                  ) : (
                    <div className="battle-effect">
                      {(['name', 'caster', 'duration', 'ac', 'attack'] as const).map((key, j) => {
                        const label = ['效果', '来源', '持续时间', '额外 AC', '攻击加值'][j]
                        return (
                          <label key={key}>
                            {label}
                            <input
                              style={fieldInput}
                              disabled={!change}
                              type={j >= 3 ? 'number' : 'text'}
                              value={effect[key] ?? ''}
                              onChange={(e) =>
                                update({
                                  ...(key === 'name' ? { description: '' } : {}),
                                  [key]:
                                    j >= 3
                                      ? e.target.value === ''
                                        ? undefined
                                        : +e.target.value
                                      : e.target.value,
                                })
                              }
                            />
                          </label>
                        )
                      })}
                      <label>
                        <input
                          disabled={!change}
                          type="checkbox"
                          checked={effect.temporary}
                          onChange={(e) => update({ temporary: e.target.checked })}
                        />
                        战斗结束移除
                      </label>
                      <button style={compactButton} onClick={() => setEditing(undefined)}>
                        完成
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
        {mobileCombat && !spells && change && (
          <div className="battle-line condition-actions">
            <button
              className="add-condition"
              type="button"
              style={compactButton}
              onClick={() => add('', '自身')}
            >
              <LuPlus />
              添加状态
            </button>
            <button
              type="button"
              style={compactButton}
              onClick={() => {
                setQuery('')
                setPicker('自身')
              }}
            >
              自己施法
            </button>
            <button type="button" style={compactButton} onClick={() => setPicker('队友')}>
              队友施法
            </button>
          </div>
        )}
        {desktopCombat && <div className="battle-footer">{controls}</div>}
      </section>
      {!spells && effects.some((e) => e.item_spell_creature) && (
        <section className="battle-panel box summon-panel" aria-label="召唤物">
          <strong>召唤物</strong>
          {effects.map(
            (e, i) =>
              e.item_spell_creature && (
                <div key={i} className="summon-row">
                  <div className="battle-line">
                    <strong>{e.item_spell_creature}</strong>
                    <label>
                      生命值
                      <input
                        type="number"
                        style={fieldInput}
                        min={0}
                        max={e.item_spell_hp || undefined}
                        disabled={!change}
                        aria-label={e.item_spell_creature + '当前生命值'}
                        value={e.summon_hp ?? ''}
                        onChange={(event) => {
                          const v = event.target.value
                          const hp =
                            v === ''
                              ? undefined
                              : Math.min(
                                  Number(e.item_spell_hp || Infinity),
                                  Math.max(0, Number(v))
                                )
                          save(effects.map((row, j) => (i === j ? { ...row, summon_hp: hp } : row)))
                        }}
                      />
                      {e.item_spell_hp && ' / ' + e.item_spell_hp}
                    </label>
                  </div>
                  <span>{[e.name, e.duration, summonLine(e)].filter(Boolean).join(' · ')}</span>
                  {e.item_spell_stats && (
                    <DetailText
                      schemaId={schema.id!}
                      ownName={e.item_spell_creature}
                      body={e.item_spell_stats}
                    />
                  )}
                </div>
              )
          )}
        </section>
      )}
      {mobileCombat && (
        <>
          <section className="battle-panel box mobile-resources" aria-label="战斗资源">
            <div className="battle-line">
              <strong>战斗资源</strong>
              {addResource}
            </div>
            {controls}
          </section>
          {change && (
            <div className="rest-actions">
              <button
                style={ghostBtn}
                onClick={() => {
                  setClearAll(false)
                  setConfirm('end')
                }}
              >
                <LuFlag />
                结束战斗
              </button>
              <button
                style={ghostBtn}
                onClick={() => {
                  setClearAll(false)
                  setRestoreCustom(false)
                  setConfirm('rest')
                }}
              >
                <LuMoon />
                长休
              </button>
            </div>
          )}
        </>
      )}
      {confirm && change && (
        <CharacterDialog
          title={rest ? '长休' : '结束战斗'}
          maxWidth={420}
          onClose={() => setConfirm(undefined)}
        >
          {(close) => (
            <>
              {rest ? (
                <>
                  <p>
                    {maxHp > 0
                      ? '生命值恢复至 ' + maxHp + '。'
                      : '未设置生命值上限，当前生命值保持不变。'}
                    恢复法术位、职业和专长资源，清除临时生命值、临时效果、专注和死亡豁免。
                  </p>
                  {spent && (
                    <p>
                      {manualDice
                        ? '生命骰记录保留，请手动分配恢复的生命骰。'
                        : sheet.cn_revised
                          ? '恢复全部生命骰。'
                          : '最多恢复 ' + recovery + ' 枚生命骰。'}
                    </p>
                  )}
                  {saved.some((r) => r.cap != null) && (
                    <label className="battle-line">
                      <input
                        type="checkbox"
                        checked={restoreCustom}
                        onChange={(e) => setRestoreCustom(e.target.checked)}
                      />
                      同时恢复自定义资源
                    </label>
                  )}
                </>
              ) : (
                <p>清除临时效果、专注和死亡豁免。保留生命值、法术位和资源消耗。</p>
              )}
              {effects.some((e) => !e.temporary) && (
                <label className="battle-line">
                  <input
                    type="checkbox"
                    checked={clearAll}
                    onChange={(e) => setClearAll(e.target.checked)}
                  />
                  同时移除长期效果
                </label>
              )}
              <div className={mobileCombat ? 'battle-line rest-confirm' : 'battle-line'}>
                <button style={compactButton} onClick={close}>
                  取消
                </button>
                <button
                  style={compactButton}
                  onClick={() => {
                    if (rest) longRest()
                    end()
                    close()
                  }}
                >
                  {rest ? '确认长休' : '确认结束'}
                </button>
              </div>
            </>
          )}
        </CharacterDialog>
      )}
      {mobileCombat && picker === '自身' && change && (
        <CharacterDialog title="自己施法" onClose={() => setPicker('')} maxWidth={440}>
          {(close) => {
            const options = [
              ...ownSpells.map((row) => ({
                name: String(row!.name),
                duration: String(row!.duration ?? ''),
                description: String(row!.description ?? ''),
                gearSource: '',
                summon: undefined,
                level: Number(row!.level ?? 0),
              })),
              ...granted,
            ]
              .filter(
                (row) => row.name.includes(query.trim()) || row.gearSource.includes(query.trim())
              )
              .sort((a, b) => a.level - b.level)
            return (
              <div className="self-cast-list">
                <input
                  type="search"
                  aria-label="搜索自己的法术"
                  placeholder="搜索法术"
                  style={fieldInput}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {options.map((row, i) => (
                  <button
                    type="button"
                    key={i}
                    style={ghostBtn}
                    onClick={() => {
                      add(
                        row.name,
                        row.gearSource || '自身',
                        row.duration,
                        row.description,
                        row.summon
                      )
                      close()
                    }}
                  >
                    <span>{row.name}</span>
                    <small>
                      {[row.gearSource, row.level ? row.level + '环' : '戏法', row.duration]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </button>
                ))}
                {!options.length && (
                  <span>
                    {query.trim()
                      ? '没有匹配的法术'
                      : requiresPreparation
                        ? '请先在法术页准备法术。'
                        : '暂无可用法术，请先在法术页添加法术。'}
                  </span>
                )}
              </div>
            )
          }}
        </CharacterDialog>
      )}
      {picker && change && !(mobileCombat && picker === '自身') && (
        <ContentBrowser
          schemaId={schema.id!}
          contentType="spell"
          typeDefinition={schema.content_types?.spell as ContentBrowserProps['typeDefinition']}
          labelOverride={picker + '施法'}
          onChoose={(_, entry) =>
            add(
              String(entry.name),
              picker,
              String(entry.duration ?? ''),
              String(entry.description ?? '')
            )
          }
          onClose={() => setPicker('')}
        />
      )}
    </>
  )
}
