import { useRef, useState } from 'react'
import useDialogFocus from '../../hooks/useDialogFocus'
import { card, scrim, goldBtn, ghostBtn, fieldInput } from './characterStyles'
import { coins, pools, type Item, type Plan } from './starterGearPlan'

const labels: Record<string, string> = {
  weaponSimple: '简易武器',
  weaponSimpleMelee: '简易近战武器',
  weaponMartial: '军用武器',
  weaponMartialMelee: '军用近战武器',
  toolArtisan: '工匠工具',
  instrumentMusical: '乐器',
  setGaming: '赌具',
  focusSpellcastingArcane: '奥术法器',
  focusSpellcastingDruidic: '德鲁伊法器',
  focusSpellcastingHoly: '圣徽',
}
function money(cp: number) {
  const { gp, sp, cp: rest } = coins(cp)
  return [gp && gp + ' 金币', sp && sp + ' 银币', rest && rest + ' 铜币'].filter(Boolean).join('、')
}
function describe(item: Item) {
  const title = item.pool ? labels[item.pool] : item.label || item.name
  return [title && title + ((item.qty || 1) > 1 ? ' × ' + item.qty : ''), item.cp && money(item.cp)]
    .filter(Boolean)
    .join('、')
}
export default function StarterGearDialog({
  plan,
  confirm,
  close,
}: {
  plan: Plan
  confirm: (items: Item[]) => void
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(ref, { onClose: close })
  const [values, set] = useState<Record<string, string>>({})
  const choose = (key: string, value: string) => set((prev) => ({ ...prev, [key]: value }))
  const selected: Item[] = []
  let complete = true
  const controls = plan.groups.map((group, i) => {
    const key = String(i)
    const index = group.length === 1 ? 0 : Number(values[key] || NaN)
    const option = group[index]
    if (!option) complete = false
    const sub = option?.flatMap((item, j) => {
      if (!item.pool) {
        selected.push(item)
        return []
      }
      const pool = item.pool
      return Array.from({ length: item.qty || 1 }, (_, n) => {
        const id = [i, index, j, n].join('-')
        if (!values[id]) complete = false
        else selected.push({ name: values[id] })
        const label = labels[pool] + ((item.qty || 1) > 1 ? ' ' + (n + 1) : '')
        return (
          <label
            key={id}
            style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-dim)' }}
          >
            {label}
            <select
              style={fieldInput}
              value={values[id] || ''}
              onChange={(e) => choose(id, e.target.value)}
            >
              <option value="">请选择</option>
              {pools[pool].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        )
      })
    })
    return (
      <div key={key} style={{ display: 'grid', gap: 6 }}>
        {group.length > 1 ? (
          <fieldset
            style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 5, minWidth: 0 }}
          >
            <legend style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
              选择 {i + 1}
            </legend>
            {group.map((items, k) => (
              <label
                key={k}
                style={{ display: 'flex', gap: 8, alignItems: 'baseline', cursor: 'pointer' }}
              >
                <input
                  type="radio"
                  name={'gear' + i}
                  checked={index === k}
                  onChange={() => choose(key, String(k))}
                  style={{ accentColor: 'var(--gold)' }}
                />
                {items.map(describe).join('、')}
              </label>
            ))}
          </fieldset>
        ) : null}
        {sub}
      </div>
    )
  })
  const fixed = plan.groups
    .filter((g) => g.length === 1)
    .flatMap((g) => g[0])
    .filter((i) => !i.pool)
  const title = plan.name + ' · 初始装备'
  return (
    <div
      style={{ ...scrim, zIndex: 1200 }}
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
    >
      <div
        style={{
          ...card,
          width: 'min(480px,92vw)',
          maxHeight: '86dvh',
          overflowY: 'auto',
          display: 'grid',
          gap: 12,
          fontSize: 14,
        }}
      >
        <strong style={{ fontSize: 17 }}>{title}</strong>
        {fixed.length > 0 && (
          <div style={{ lineHeight: 1.6 }}>
            <span style={{ color: 'var(--text-dim)' }}>固定获得　</span>
            {fixed.map(describe).join('、')}
          </div>
        )}
        {controls}
        <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
          每个角色的职业和背景各可领取一次，更换后不重复发放。
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={ghostBtn} onClick={close}>
            稍后领取
          </button>
          <button
            type="button"
            style={{ ...goldBtn, opacity: complete ? 1 : 0.5 }}
            disabled={!complete}
            onClick={() => confirm(selected)}
          >
            领取初始装备
          </button>
        </div>
      </div>
    </div>
  )
}
