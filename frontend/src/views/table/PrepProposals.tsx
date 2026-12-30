import { useState } from 'react'
import api from '../../api/client'
import { goldBtn, ghostBtn } from '../../components/characters/characterStyles'
import { LuChevronDown } from 'react-icons/lu'
import useExitPresence from '../../hooks/useExitPresence'
import { useTable, type Module } from './store'

const base = '/table/prep-tasks'
const titles: Record<string, string> = {
  disclosure: '披露条件',
  text: '正文',
  identity: '身份',
  goal: '目标',
  appearance: '外貌',
  order: '顺序',
  numbers: '数值',
  links: '关联',
  branches: '分支',
  facts: '细节',
  name: '名称',
  kind: '类型',
  when: '时间',
  tags: '标签',
  global: '全局事件',
  templateName: '数值模板',
  secret: '主持私密',
  page: '页码',
  pages: '涉及页',
  quote: '引文',
  sources: '来源',
}
type Edit = {
  id: string
  state: 'pending' | 'applied' | 'rejected' | 'undone'
  mode: 'performance' | 'edit' | 'adaptation'
  instruction: string
  diff: {
    id: string
    name: string
    before: Record<string, unknown> | null
    after: Record<string, unknown>
  }[]
}
export function Proposals({
  m,
  locked,
  close,
  onExpand,
}: {
  m: Module
  locked: boolean
  close: () => void
  onExpand?: (expanded: boolean) => void
}) {
  const { savedRevision, refreshSaved } = useTable() ?? {}
  const module = m.id
  const [expanded, expand] = useState(false)
  const mounted = useExitPresence(expanded)
  const [items, setItems] = useState<Edit[]>()
  const names = new Map(m.entries.map((e) => [e.id, e.name]))
  for (const item of items ?? []) for (const d of item.diff) if (!d.before) names.set(d.id, d.name)
  function display(value: unknown, key = ''): string {
    if (Array.isArray(value)) return value.map((v) => display(v, key)).join('、') || '无'
    if (value && typeof value === 'object')
      return Object.entries(value)
        .map(([k, v]) => display(v, k))
        .join(' · ')
    if (key === 'to' || key === 'related') return names.get(String(value)) ?? String(value)
    return typeof value === 'boolean' ? (value ? '是' : '否') : String(value ?? '未填')
  }
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  async function run(path = 'proposals/list') {
    wait(true)
    fail('')
    try {
      if (!path.endsWith('list')) await savedRevision?.(true)
      const data = await api.post(base + '/edits/' + path, { module })
      if (Array.isArray(data)) {
        setItems(data.filter((x) => ['pending', 'applied'].includes(x.state)))
        expand(true)
        onExpand?.(true)
      } else if (path.endsWith('reject'))
        setItems(items?.filter((x) => !path.startsWith(x.id + '/')))
      else {
        await refreshSaved?.((data as { revision: number }).revision)
        close()
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '无法核对提案，请刷新后重试')
    } finally {
      wait(false)
    }
  }
  if (!savedRevision) return null
  return (
    <>
      <button
        type="button"
        style={ghostBtn}
        aria-expanded={expanded}
        disabled={busy}
        onClick={() => (expanded ? (expand(false), onExpand?.(false)) : void run())}
      >
        <LuChevronDown size={14} /> {expanded ? '收起 MCP 修改' : '查看 MCP 修改'}
      </button>
      {error && <div role="alert">{error}</div>}
      {mounted && items && (
        <div className="pt-stack prep-delivery" data-open={expanded} inert={!expanded}>
          {!items.length && <span>暂无待处理或可撤销的修改</span>}
          {items.map((item) => (
            <section key={item.id} className="pt-stack prep-diff-group">
              <strong>
                {{ performance: 'AI 演出稿', edit: '局部整理', adaptation: 'AI 改编' }[item.mode]} ·{' '}
                {item.instruction}
              </strong>
              {item.diff.map((d) => (
                <div key={d.id}>
                  <strong>{d.name}</strong>
                  {Object.entries(d.after)
                    .filter(([k]) => k !== 'id')
                    .map(([k, v]) => (
                      <div className="record-diff" key={k}>
                        <strong>{titles[k] || k}</strong>
                        <div>
                          {d.before && (
                            <div className="record-old">
                              <span>原</span>
                              <div>{display(d.before[k])}</div>
                            </div>
                          )}
                          <div className="record-new">
                            <span>新</span>
                            <div>{display(v)}</div>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              ))}
              <div className="row">
                {item.state === 'pending' ? (
                  <>
                    <button
                      disabled={busy}
                      type="button"
                      onClick={() => void run(item.id + '/reject')}
                    >
                      拒绝
                    </button>
                    <button
                      style={goldBtn}
                      disabled={locked || busy}
                      type="button"
                      onClick={() => void run(item.id + '/apply')}
                    >
                      确认并保存本次修改
                    </button>
                  </>
                ) : (
                  <button
                    disabled={locked || busy}
                    type="button"
                    onClick={() => void run(item.id + '/undo')}
                  >
                    撤销本次修改
                  </button>
                )}
              </div>
            </section>
          ))}
          {locked && <div role="alert">已有存档引用，请在独立副本中修改。</div>}
        </div>
      )}
    </>
  )
}
