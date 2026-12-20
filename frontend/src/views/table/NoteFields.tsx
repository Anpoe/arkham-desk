import DisclosureEditor from './DisclosureEditor'
import TagEditor from './TagEditor'
import NoteFacts from './NoteFacts'
import { NpcFields } from './NpcFields'
import { useState, type ReactNode } from 'react'
import { LuX, LuBookOpen, LuEye, LuTags, LuListChecks, LuSwords } from 'react-icons/lu'
import type { Entry, Module } from './store'
const headings: Record<string, string> = {
  概览: '模组概览',
  真相: '幕后脉络',
  导入: '开团准备',
  人物: '扮演与互动',
  怪物: '生态与应对',
  组织: '组织运作',
  派系: '势力与行动',
  地点: '探索与发现',
  事件: '事件进程',
  物品: '来历与用途',
  宝藏与物品: '物品与效果',
  规则: '机制与裁定',
  遭遇: '遭遇流程',
  结局: '结局与后续',
  线索: '调查与指向',
  传闻与线索: '调查与指向',
  场景: '场景演绎',
  随机表: '掷骰与结果',
  任务: '任务进程',
  便签: '笔记',
}
export function archiveHeading(kind: string) {
  return headings[kind] ?? '条目内容'
}
export function NoteFields({
  m,
  entry: e,
  update,
  linkStory,
  saveTemplate,
  children,
}: {
  children?: ReactNode
  m: Module
  entry: Entry
  saveTemplate?: (name: string, value: string) => void
  linkStory?: () => void
  update: (patch: Partial<Entry>) => void
}) {
  const links = e.links ?? []
  const [panel, setPanel] = useState('正文')
  const stats = ['人物', '怪物'].includes(e.kind)
  const tabs = [
    { name: '正文', icon: LuBookOpen, count: '' },
    ...(stats
      ? [
          {
            name: '数值',
            icon: LuSwords,
            count: '',
          },
        ]
      : []),
    { name: '披露', icon: LuEye, count: e.disclosure?.split('\n').filter(Boolean).length || '' },
    { name: '关联', icon: LuTags, count: links.length || '' },
    ...(e.facts?.length ? [{ name: '细节', icon: LuListChecks, count: e.facts.length }] : []),
  ]
  const active = tabs.some((t) => t.name === panel) ? panel : '正文'
  return (
    <div className="archive-content">
      <div className="archive-nav" role="group" aria-label="档案分区">
        {tabs.map(({ name, icon: Icon, count }) => (
          <button
            type="button"
            key={name}
            aria-pressed={active === name}
            onClick={() => setPanel(name)}
          >
            <Icon />
            {name === '关联' ? (
              <>
                <span className="wide-name">标签与</span>关联
              </>
            ) : (
              name
            )}
            {count !== '' && <small>{count}</small>}
          </button>
        ))}
      </div>
      <div hidden={active !== '正文'} className="archive-page fade-in">
        <div className="note-fields folio-fields">
          {e.kind === '人物' && (
            <div className="archive-profile">
              <label>
                身份
                <textarea
                  rows={2}
                  aria-label="身份"
                  value={e.identity ?? ''}
                  onChange={(x) => update({ identity: x.target.value })}
                />
              </label>
              <label>
                外貌
                <textarea
                  rows={2}
                  aria-label="外貌"
                  value={e.appearance ?? ''}
                  onChange={(x) => update({ appearance: x.target.value })}
                />
              </label>
              <label>
                目标
                <textarea
                  rows={2}
                  aria-label="目标"
                  value={e.goal ?? ''}
                  onChange={(x) => update({ goal: x.target.value })}
                />
              </label>
            </div>
          )}
          {(e.kind === '事件' || e.when || e.order != null) && (
            <>
              <label>
                发生时间
                <input
                  aria-label="发生时间"
                  title="例如第一天黄昏或午夜"
                  value={e.when ?? ''}
                  onChange={(x) => update({ when: x.target.value })}
                />
              </label>
              <label>
                时间线顺序
                <input
                  aria-label="时间线顺序"
                  type="number"
                  title="数字越小越靠前"
                  aria-description="数字越小越靠前"
                  value={e.order ?? ''}
                  onChange={(x) =>
                    update({ order: x.target.value ? Math.trunc(+x.target.value) : undefined })
                  }
                />
              </label>
            </>
          )}
        </div>
        {children}
      </div>
      {stats && (
        <div hidden={active !== '数值'} className="archive-page fade-in">
          <div className="note-fields folio-fields archive-stats">
            <NpcFields saveTemplate={saveTemplate} m={m} e={e} update={update} />
          </div>
        </div>
      )}
      <div hidden={active !== '披露'} className="archive-page fade-in">
        <div className="note-fields folio-fields archive-rules">
          <DisclosureEditor
            system={m.system}
            value={e.disclosure ?? ''}
            change={(disclosure) => update({ disclosure })}
          />
        </div>
      </div>
      <div hidden={active !== '关联'} className="archive-page fade-in">
        <div className="note-fields folio-fields archive-links">
          <div className="archive-taxonomy">
            <TagEditor
              tags={e.tags ?? []}
              suggestions={
                m.system === 'dnd'
                  ? e.kind === '宝藏与物品'
                    ? [
                        '魔法物品',
                        '金币宝藏',
                        '普通道具',
                        '消耗品',
                        '任务物品',
                        '普通',
                        '非普通',
                        '稀有',
                        '极稀有',
                        '传说',
                      ]
                    : ['主线', '支线', '重要', '秘密', '待确认']
                  : ['关键', '线索', '秘密', '待确认']
              }
              change={(tags) => update({ tags })}
            />
            <label className="folio-link-picker">
              <span>
                关联条目 <small>{links.length}</small>
              </span>
              <select
                aria-label="添加关联"
                value=""
                onChange={(x) =>
                  x.target.value === 'story-picker'
                    ? linkStory?.()
                    : update({ links: [...links, { to: x.target.value, label: '关联' }] })
                }
              >
                <option value="" disabled>
                  ＋ 添加关联
                </option>
                {linkStory && <option value="story-picker">从故事集关联…</option>}
                {m.entries
                  .filter((a) => a !== e)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.kind} · {a.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {!!links.length && (
            <div className="relation-columns" aria-hidden="true">
              <span>关系</span>
              <span>关联对象</span>
              <span>分类</span>
            </div>
          )}
          {links.map((l, i) => (
            <div key={i} className="note-rel">
              <input
                aria-label={'关系名称 ' + (i + 1)}
                value={l.label}
                onChange={(x) =>
                  update({
                    links: links.map((a, j) => (i === j ? { ...a, label: x.target.value } : a)),
                  })
                }
              />
              <span className="relation-target">
                {m.entries.find((a) => a.id === l.to)?.name || '未命名条目'}
              </span>
              <small>{m.entries.find((a) => a.id === l.to)?.kind}</small>
              <button
                title="移除关联"
                aria-label={'移除关联 ' + (i + 1)}
                onClick={() => update({ links: links.filter((_, j) => i !== j) })}
              >
                <LuX />
              </button>
            </div>
          ))}
        </div>
      </div>
      {!!e.facts?.length && (
        <div hidden={active !== '细节'} className="archive-page fade-in">
          <NoteFacts m={m} entry={e} update={update} />
        </div>
      )}
    </div>
  )
}
