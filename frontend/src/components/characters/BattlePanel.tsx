import CharacterDialog from './CharacterDialog'
import { content } from '../../api'
import DetailText from './DetailText'
import { useState, useEffect } from 'react'
import { LuMinus, LuPlus, LuX, LuPencil } from 'react-icons/lu'
import ContentBrowser, { type ContentBrowserProps, type ContentRefValue } from './ContentBrowser'
import { entryRow } from './entryRows'
import { fieldInput, ghostBtn } from './characterStyles'
import type { SheetDocument } from './LayoutRenderer'
import './battle.css'

type Values = Record<string, unknown>
type Resource = { name: string; used: number; cap?: number }
type Effect = {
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
  spells: boolean
  change?: (name: string, value: unknown) => void
}
const compactButton = { ...ghostBtn, padding: '5px 8px' }
const signed = (n: number) => (n > 0 ? '+' + n : String(n))
const mage = /^(法师护甲|法术护甲|Mage Armor)$/i
export function resources(sheet: Values, entries: Values) {
  const level = Number(sheet.level) || 1
  const revised = !!sheet.cn_revised
  const prof = Number(sheet.proficiency) || 2
  const name = (v: unknown) => String(entryRow(null, v, sheet, entries)?.name || '')
  const klass = name(sheet.klass)
  const charisma = Math.max(1, Number(sheet.charisma_mod) || 1)
  const list: [string, number][] = []
  if (/^(术士|sorcerer)$/i.test(klass) && level >= 2) list.push(['术法点', level])
  if (/^(武僧|monk)$/i.test(klass) && level >= 2) list.push([revised ? '专注点' : '气', level])
  if (/^(战士|fighter)$/i.test(klass)) {
    list.push(['回气', revised ? (level >= 10 ? 4 : level >= 4 ? 3 : 2) : 1])
    if (level >= 2) list.push(['动作如潮', level >= 17 ? 2 : 1])
    if (level >= 9) list.push(['不屈', level >= 17 ? 3 : level >= 13 ? 2 : 1])
  }
  if (/^(吟游诗人|bard)$/i.test(klass)) list.push(['诗人激励', charisma])
  if (/^(圣武士|paladin)$/i.test(klass)) list.push(['圣疗池', level * 5])
  if (/^(牧师|cleric)$/i.test(klass) && level >= 2)
    list.push(['引导神力', (level >= 18 ? 3 : level >= 6 ? 2 : 1) + (revised ? 1 : 0)])
  if (/^(德鲁伊|druid)$/i.test(klass) && level >= 2 && (revised || level < 20))
    list.push(['荒野形态', revised && level >= 6 ? (level >= 17 ? 4 : 3) : 2])
  if (/^(野蛮人|barbarian)$/i.test(klass) && (revised || level < 20))
    list.push(['狂暴', level >= 17 ? 6 : level >= 12 ? 5 : level >= 6 ? 4 : level >= 3 ? 3 : 2])
  if (/^(游荡者|rogue)$/i.test(klass) && level >= 20) list.push(['幸运一击', 1])
  if (/^(游侠|ranger)$/i.test(klass) && revised) list.push(['猎人印记', prof])
  if (/^(法师|wizard)$/i.test(klass)) list.push(['奥术回想', 1])
  if (/^(魔契师|邪术师|warlock)$/i.test(klass) && revised && level >= 2) list.push(['奇术回能', 1])
  if (/^(奇械师|artificer)$/i.test(klass) && level >= 7)
    list.push(['灵光一闪', Math.max(1, Number(sheet.intelligence_mod) || 1)])
  if (Array.isArray(sheet.feats) && sheet.feats.some((x) => /^(幸运|幸运儿|Lucky)$/i.test(name(x))))
    list.push(['幸运点', revised ? prof : 3])
  return list
}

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
  if (!text) return <span>{text == null && effect.name ? '正在读取描述…' : '暂无法术描述'}</span>
  return <DetailText schemaId={schemaId} ownName={effect.name} body={text} />
}

export default function BattlePanel({ data, sheet, entries, schema, spells, change }: Props) {
  const [reading, setReading] = useState<number>()
  const [editing, setEditing] = useState<number>()
  const [clearAll, setClearAll] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [picker, setPicker] = useState('')
  const effects = (data.battle_effects || []) as Effect[]
  const saved = (data.battle_resources || []) as Resource[]
  const known = (data.spells || []) as ContentRefValue[]
  const ownSpells = known
    .map((row) => entryRow(null, row, sheet, entries))
    .filter((row) => row?.name)
  const auto = resources(sheet, entries)
  const granted = ['equipment', 'magic_items'].flatMap((key) =>
    (Array.isArray(data[key]) ? data[key] : []).flatMap((item) => {
      const row = entryRow(null, item, sheet, entries)
      return row?.equipped &&
        Number(row.qty ?? 1) > 0 &&
        (!row.needs_attunement || row.attuned) &&
        row.item_spell
        ? [{ name: String(row.item_spell), source: String(row.name) }]
        : []
    })
  )
  const save = (next: Effect[]) => change?.('battle_effects', next)
  function add(name: string, caster: string, duration = '', description = '') {
    setReading(undefined)
    setEditing(name ? undefined : effects.length)
    save([
      ...effects,
      {
        name,
        caster,
        duration,
        description,
        temporary: !mage.test(name) && !/(小时|天|日|hour|day)/i.test(duration),
        ac: name === '护盾术' ? 5 : name === '信仰之盾' ? 2 : undefined,
      },
    ])
  }
  function end() {
    setEditing(undefined)
    setReading(undefined)
    save(clearAll ? [] : effects.filter((e) => !e.temporary))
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
    const current = Math.max(0, cap - r.used)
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
  return (
    <section className="battle-panel box" aria-label={spells ? '法术效果' : '战斗状态'}>
      <div className="battle-line">
        <strong>{spells ? '法术效果' : '战斗状态'}</strong>
        {change && (
          <>
            {spells ? (
              <>
                {ownSpells.length > 0 ? (
                  <select
                    className="known-effect"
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
                    <option value="catalog">从法术库选择…</option>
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
            ) : (
              <>
                <button style={compactButton} onClick={() => add('', '自身')}>
                  添加状态
                </button>
                <button
                  style={compactButton}
                  onClick={() => {
                    setClearAll(false)
                    setConfirm(true)
                  }}
                >
                  结束战斗
                </button>
              </>
            )}
          </>
        )}
      </div>
      {known
        .filter((r) => r._per?.concentrating)
        .map((r, i) => (
          <div key={i}>专注 · {String(entryRow(null, r, sheet, entries)?.name || '法术')}</div>
        ))}
      {granted.map((g, i) => (
        <div className="battle-line" key={i}>
          {g.source} · {g.name}
          {change && (
            <button style={compactButton} onClick={() => add(g.name, g.source)}>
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
                style={{ ...compactButton, flex: 1, whiteSpace: 'normal', textAlign: 'left' }}
                title={mage.test(effect.name) ? '未穿甲时，护甲等级为 13 + 敏捷调整值' : undefined}
                aria-expanded={open}
                onClick={() => {
                  setEditing(undefined)
                  setReading(reading === i ? undefined : i)
                }}
              >
                {open ? '▾' : '▸'}{' '}
                <span className="effect-summary">
                  {[
                    effect.name || '新状态',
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
                    .join(' · ')}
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
      {!spells && (
        <>
          <div className="battle-counters">
            {auto.map(([name, cap]) =>
              counter(saved.find((r) => r.name === name && r.cap == null) ?? { name, used: 0 }, cap)
            )}
            {saved.filter((r) => r.cap != null).map((r) => counter(r, r.cap!, true))}
          </div>
          <div className="battle-line">
            <label>
              坐骑{' '}
              <input
                style={fieldInput}
                value={String(data.mount ?? '')}
                disabled={!change}
                onChange={(e) => change?.('mount', e.target.value)}
              />
            </label>
            {change && (
              <button
                style={compactButton}
                onClick={() =>
                  change('battle_resources', [...saved, { name: '', used: 0, cap: 1 }])
                }
              >
                添加资源
              </button>
            )}
          </div>
        </>
      )}
      {confirm && change && (
        <CharacterDialog title="结束战斗" maxWidth={420} onClose={() => setConfirm(false)}>
          {(close) => (
            <>
              <p>清除临时效果、专注和死亡豁免。保留生命值、法术位和资源消耗。</p>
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
              <div className="battle-line">
                <button style={compactButton} onClick={close}>
                  取消
                </button>
                <button
                  style={compactButton}
                  onClick={() => {
                    end()
                    close()
                  }}
                >
                  确认结束
                </button>
              </div>
            </>
          )}
        </CharacterDialog>
      )}
      {picker && change && (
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
    </section>
  )
}
