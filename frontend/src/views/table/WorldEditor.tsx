import { useState } from 'react'
import { kinds, views, empty, type Memory, type Write } from './worldTypes'

export default function Editor({
  initial,
  write,
  cancel,
}: {
  initial: Memory
  write: Write
  cancel: () => void
}) {
  const [r, set] = useState({ ...empty, ...initial })
  const field = (
    key: 'subject' | 'slot' | 'value' | 'basis' | 'sender' | 'correction',
    label: string,
    hint: string,
    optional = false
  ) => (
    <label title={hint}>
      {label}
      <input
        autoFocus={key === 'subject'}
        required={!optional}
        placeholder={hint}
        value={r[key]}
        maxLength={key === 'value' ? 360 : ['basis', 'correction'].includes(key) ? 240 : 80}
        onChange={(e) => set({ ...r, [key]: e.target.value })}
      />
    </label>
  )
  return (
    <form
      className="wd-grid fade-in"
      onSubmit={(e) => {
        e.preventDefault()
        void (async () => {
          const args = { ...r }
          delete args.active
          delete args.at
          delete args.source
          if (await write('record_world', args)) cancel()
        })()
      }}
    >
      <label>
        类别
        <select value={r.kind} onChange={(e) => set({ ...empty, kind: e.target.value })}>
          {kinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      {field('subject', views.indexOf(r.view) > 1 ? '知情人' : '对象', '名称')}
      <label>
        记录类型
        <select
          value={r.view}
          onChange={(e) => set({ ...r, view: e.target.value, public: false, sender: '' })}
        >
          {views.slice(0, r.kind === '人物' ? undefined : 2).map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      {field('slot', r.view === '关系' ? '关系对象' : '属性', '如建筑、首领、到岗状态')}
      {field('value', '内容', '当前值或个人判断')}
      {field('basis', '来源', '如亲眼确认、报纸、推测')}
      {views.indexOf(r.view) > 1 ? (
        field('sender', '传递人', '转述时填写', true)
      ) : (
        <label className="pt-row">
          <input
            type="checkbox"
            checked={r.public}
            onChange={(e) => set({ ...r, public: e.target.checked })}
          />
          玩家已获知，公开此条
        </label>
      )}
      {field('correction', '变更依据', '纠错、转移或修复时填写', true)}
      <div className="pt-row">
        <button type="submit">保存记录</button>
        <button type="button" onClick={cancel}>
          取消
        </button>
      </div>
    </form>
  )
}
