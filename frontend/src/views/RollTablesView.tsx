import { Woodcut } from './table/TableWoodcut'
import { Trial } from './table/RollTrial'
import { requestId } from './table/tableDraft'
import { useState } from 'react'
import {
  LuDices,
  LuPlus,
  LuSearch,
  LuPencil,
  LuCopy,
  LuCodeXml,
  LuTrash2,
  LuCheck,
} from 'react-icons/lu'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import CharacterDialog from '../components/characters/CharacterDialog'
import { categories, examples, TableGlyph } from './table/TableArtwork'
import { parseRandomTable, RandomTableEditor } from './table/RandomTableEditor'
import { root, useLibrary, type Sheet } from './table/RollControls'
import './table/folio.css'

export default function RollTablesView() {
  const { t } = useTranslation()
  const { data, status, refresh } = useLibrary()
  const [q, search] = useState('')
  const [draft, edit] = useState<Sheet>()
  const [raw, toggle] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [dirty, mark] = useState(false)
  function open(sheet: Sheet) {
    edit(sheet)
    mark(false)
    fail('')
    toggle(false)
  }
  function change(patch: Partial<Sheet>) {
    edit((prev) => prev && { ...prev, ...patch })
    mark(true)
  }
  async function save(remove: boolean, close: () => void) {
    if (
      !draft ||
      busy ||
      (remove && !confirm('删除这张通用表？已复制到模组的内容和历史抽取记录将保留。'))
    )
      return
    wait(true)
    fail('')
    try {
      await api.post(root + '/save', { ...draft, remove })
      if (!remove) {
        filter('')
        search('')
        choose(draft.id)
      }
      mark(false)
      refresh()
      close()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const sheets = data?.tables ?? []
  const [category, filter] = useState('')
  const [selected, choose] = useState('')
  const all = [...sheets, ...examples]
  const eligible = all.filter((item) => !category || item.category === category)
  const list = eligible.filter((item) =>
    (item.name + ' ' + item.category).toLowerCase().includes(q.trim().toLowerCase())
  )
  const current = list.find((item) => item.id === selected) ?? list[0]
  const parsed = current && parseRandomTable(current.text)
  const [hit, markHit] = useState<{ id: string; span: string; text: string }>()

  return (
    <div className="rt-page fade-in">
      <header className="rt-top">
        <h1>
          <LuDices />
          {t('nav.tables')}
        </h1>
        <label className="rt-search">
          <LuSearch size={16} />
          <input
            type="search"
            value={q}
            aria-label="搜索随机表"
            placeholder="搜索表名或分类"
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="rt-primary"
          onClick={() =>
            open({ id: requestId(), version: 0, name: '', category: category || '其他', text: '' })
          }
        >
          <LuPlus />
          新建
        </button>
      </header>
      <div className="rt-tabs">
        {['', ...categories.filter((c) => all.some((item) => item.category === c))].map((c) => (
          <button key={c} aria-pressed={category === c} onClick={() => filter(c)}>
            {c || '全部'}
          </button>
        ))}
      </div>
      {status}
      {data && (
        <div className="rt-spread">
          <nav aria-label="随机表目录">
            {[true, false].map((own) => {
              const group = list.filter((r) => !!r.version === own)
              return group.length ? (
                <section key={String(own)}>
                  <h3>
                    {own ? '我的表' : '示例表'}
                    <small>{group.length}</small>
                  </h3>
                  {group.map((r) => (
                    <button
                      key={r.id}
                      aria-pressed={r.id === current?.id}
                      onClick={() => choose(r.id)}
                    >
                      <TableGlyph name={r.name} />
                      <span>{r.name}</span>
                      <small>{r.text.match(/\|\s*(\d*d\d+)\s*\|/i)?.[1]?.toUpperCase()}</small>
                    </button>
                  ))}
                </section>
              ) : null
            })}
          </nav>
          {current && parsed ? (
            <article className="fade-in" key={current.id}>
              <div className="rt-cover">
                <Woodcut />
                <div>
                  <small>
                    {current.version ? '我的表' : '示例表'}　/　{current.category}
                  </small>
                  <h2>{current.name}</h2>
                </div>
              </div>
              <div className="rt-bar">
                <b>{parsed.dieLabel.toUpperCase()}</b>
                <small>{parsed.rows.length} 项</small>
                <button
                  onClick={() => open(current.version ? current : { ...current, id: requestId() })}
                >
                  {current.version ? <LuPencil /> : <LuCopy />}
                  {current.version ? '编辑' : '另存为'}
                </button>
                <Trial
                  text={current.text}
                  key={current.text}
                  onRoll={(span) => markHit({ id: current.id, text: current.text, span })}
                />
              </div>
              {parsed.intro && <p>{parsed.intro}</p>}
              {current.text.includes('|') && (
                <table>
                  <thead>
                    <tr>
                      <th>点数</th>
                      <th>结果</th>
                      {parsed.rows.some((r) => r.note) && <th>说明</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.rows.map((r, i) => (
                      <tr
                        key={i}
                        className={
                          hit?.id === current.id && hit.text === current.text && hit.span === r.roll
                            ? 'rt-hit'
                            : ''
                        }
                      >
                        <td>{r.roll}</td>
                        <td>{r.result}</td>
                        {parsed.rows.some((row) => row.note) && <td>{r.note}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>
          ) : (
            <p>没有匹配的随机表</p>
          )}
        </div>
      )}
      {draft && (
        <CharacterDialog
          maxWidth={720}
          title={
            <span className="rt-heading">
              <LuDices />
              {draft.version ? '编辑随机表' : '新建随机表'}
            </span>
          }
          onClose={() => {
            if (!busy && (!dirty || confirm('放弃未保存的修改？'))) edit(undefined)
          }}
          footer={
            <div className="rt-foot">
              {!!draft.version && (
                <button
                  className="rt-remove"
                  disabled={busy}
                  type="submit"
                  form="rt-edit"
                  value="remove"
                >
                  <LuTrash2 />
                  删除
                </button>
              )}
              {error && <span role="alert">{error}</span>}
              <button aria-pressed={raw} onClick={() => toggle(!raw)}>
                <LuCodeXml />
                {raw ? '表格编辑' : 'Markdown'}
              </button>
              <button
                className="rt-primary"
                disabled={busy || !draft.name.trim() || !draft.text.trim()}
                type="submit"
                form="rt-edit"
                value="save"
              >
                <LuCheck />
                保存
              </button>
            </div>
          }
        >
          {(close) => (
            <div className="rt-form">
              <div className="rt-name">
                <input
                  maxLength={200}
                  aria-label="表名"
                  placeholder="填写表名"
                  value={draft.name}
                  onChange={(e) => change({ name: e.target.value })}
                />
                <select
                  aria-label="分类"
                  value={draft.category}
                  onChange={(e) => change({ category: e.target.value })}
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              {raw ? (
                <div className="rt-stack fade-in">
                  <textarea
                    rows={12}
                    aria-label="Markdown"
                    value={draft.text}
                    onChange={(e) => change({ text: e.target.value })}
                  />
                  <Trial key={draft.text} text={draft.text} />
                </div>
              ) : (
                <RandomTableEditor text={draft.text} change={(text) => change({ text })} global />
              )}
              <form
                id="rt-edit"
                onSubmit={(event) => {
                  event.preventDefault()
                  void save(
                    ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value ===
                      'remove',
                    close
                  )
                }}
              />
            </div>
          )}
        </CharacterDialog>
      )}
    </div>
  )
}
