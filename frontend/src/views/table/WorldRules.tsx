import { LuPlus, LuTrash2 } from 'react-icons/lu'
import { type Snapshot, baseRule, type Rule } from './worldTypes'

export default function Rules({
  type,
  list,
  set,
  data,
}: {
  type: 'needs' | 'cancel' | 'effects'
  list: Rule[]
  set: (v: Rule[]) => void
  data: Snapshot
}) {
  const effect = type === 'effects'
  const label = { needs: '前置条件', cancel: '取消条件 · 任一', effects: '执行后果' }[type]
  return (
    <section className="wd-rules pt-stack">
      <div className="pt-row">
        <b>{label}</b>
        <button
          type="button"
          aria-label={'添加' + label}
          disabled={list.length >= 12}
          onClick={() => set([...list, { ...baseRule }])}
        >
          <LuPlus />
          添加
        </button>
      </div>
      {list.map((r, i) => {
        const change = (v: Partial<Rule>) =>
          set(list.map((old, j) => (i === j ? { ...old, ...v } : old)))
        const choice = (k: keyof Rule, title: string, items: string[]) => (
          <select
            aria-label={title}
            value={r[k]}
            onChange={(e) =>
              change({ [k]: e.target.value, ...(k === 'kind' ? { view: '事实' } : {}) })
            }
          >
            {items.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )
        const text = (k: keyof Rule, title: string, options: string[]) => {
          const id = type + i + k
          return (
            <>
              <input
                list={id}
                required
                maxLength={k === 'value' ? 360 : 80}
                value={r[k]}
                placeholder={title}
                aria-label={title}
                onChange={(e) => change({ [k]: e.target.value })}
              />
              <datalist id={id}>
                {Array.from(new Set(options)).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </datalist>
            </>
          )
        }
        const rows = data.rows.filter((v) => v.kind === r.kind)
        return (
          <div key={i} className="wd-rule fade-in">
            {choice('kind', '类别', ['人物', '地点', '物品', '事件', '组织'])}
            {text('subject', '对象', [
              ...rows.map((v) => v.subject),
              ...(r.kind === '事件' ? data.plans.map((v) => v.title) : []),
            ])}
            {choice(
              'view',
              '视角',
              r.kind === '人物'
                ? ['事实', '已知', '判断', '秘密', '谎言', '关系', '披露条件', '经历', '传闻']
                : ['事实', '传闻']
            )}
            {text('slot', '属性', [
              ...rows.filter((v) => v.subject === r.subject).map((v) => v.slot),
              '状态',
              '位置',
              '生死',
              '数量',
              '线索',
            ])}
            {!effect &&
              choice('op', '判断', ['等于', '不等于', '至少', '至多', '已记录', '未记录'])}
            {!['已记录', '未记录'].includes(r.op) &&
              text('value', '值', [
                ...rows.filter((v) => v.slot === r.slot).map((v) => v.value),
                '已完成',
                '已获得',
              ])}
            <button
              type="button"
              aria-label="移除此项"
              onClick={() => set(list.filter((_, j) => j !== i))}
            >
              <LuTrash2 />
            </button>
          </div>
        )
      })}
    </section>
  )
}
