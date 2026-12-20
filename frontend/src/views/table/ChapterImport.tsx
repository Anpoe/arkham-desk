import { useMemo, useRef, useState, useEffect } from 'react'
import { LuPlus, LuSparkles, LuX } from 'react-icons/lu'
import api from '../../api/client'
import { goldBtn } from '../../components/characters/characterStyles'
import PrepDialog from './PrepDialog'
import type { Module } from './store'
import type { Story } from './story'
import type { DocumentPart } from './moduleResources'
import {
  bookUnits,
  completeCuts,
  detect,
  makeChapters,
  scanParts,
  type Outline,
  type Cut,
} from './campaign'

export default function ChapterImport({
  m,
  doc,
  stories,
  uid,
  close,
  save,
}: {
  m: Module
  doc?: DocumentPart
  stories: Story[]
  uid: () => string
  close: () => void
  save: (story: Story, chapters: Module[]) => void
}) {
  const source = doc?.text ?? m.source ?? ''
  const { units, paged } = useMemo(() => bookUnits(source), [source])
  const unit = paged ? '页' : '行'
  const [target, select] = useState(stories.find((s) => s.id === m.storyId && s.campaign)?.id ?? '')
  const existing = stories.find((s) => s.id === target)
  const [name, rename] = useState(
    (doc?.title || m.title || '未命名战役').replace(/\.(pdf|txt|md)$/i, '').slice(0, 80)
  )
  const [cuts, setCuts] = useState(() => detect(units, m.title))
  const [outlines, setOutlines] = useState<Outline[]>([])
  const [progress, status] = useState('')
  const [error, fail] = useState('')
  const request = useRef<AbortController | null>(null)
  const submit = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) (cancel.current ?? submit.current)?.focus()
  }, [progress])
  const commit = useRef<(() => void) | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  function patch(i: number, c: Partial<Cut>) {
    fail('')
    setCuts(cuts.map((row, j) => (j === i ? { ...row, ...c } : row)))
  }
  function insert(i: number) {
    const from = units.findIndex((u) => u.number === cuts[i].start)
    const end = cuts[i + 1] ? units.findIndex((u) => u.number === cuts[i + 1].start) : units.length
    if (from < 0 || end - from < 2) {
      fail('本章没有可拆分的' + unit + '，请调整起点')
      return
    }
    const next = units[Math.floor((from + end) / 2)]
    setCuts([...cuts.slice(0, i + 1), { start: next.number, name: '新章节' }, ...cuts.slice(i + 1)])
    fail('')
  }
  async function scan() {
    const parts = scanParts(units)
    if (
      !confirm(
        '将分 ' + parts.length + ' 次把所选原文发送给备团模型，可能计费。完成后替换当前分章草稿。'
      )
    )
      return
    const ctrl = new AbortController()
    request.current = ctrl
    fail('')
    const result: Outline[] = []
    const warnings: string[] = []
    try {
      for (const [i, text] of parts.entries()) {
        status('通读全书 ' + (i + 1) + ' / ' + parts.length)
        const data = (await api.post(
          '/table/campaign-scan',
          {
            module: { id: m.id, title: m.title, system: m.system, entries: [] },
            prompts: {},
            text,
            campaign: result.at(-1)?.name ?? '',
          },
          { signal: ctrl.signal }
        )) as { chapters: Outline[]; warnings?: string[] }
        ctrl.signal.throwIfAborted()
        result.push(...data.chapters)
        warnings.push(...(data.warnings ?? []))
      }
      setCuts(
        completeCuts(
          units,
          result.filter((r, i) => !i || !r.continuation),
          name
        )
      )
      setOutlines(result)
      if (warnings.length) fail(warnings.join(' · '))
    } catch (e) {
      if (!ctrl.signal.aborted) fail(String(e))
    } finally {
      status('')
    }
  }
  return (
    <PrepDialog
      title="长模组分章"
      width={720}
      close={() => (commit.current ? commit.current() : close())}
    >
      {(dismiss) => (
        <form
          className="story-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (progress || cuts.length < 2) return
            try {
              if (!existing && (!name.trim() || stories.some((s) => s.name === name.trim())))
                throw Error('请填写未使用的战役名称')
              const story = existing ?? { id: uid(), name: name.trim(), campaign: true }
              const chapters = makeChapters(m, doc, story.id, cuts, outlines, uid)
              commit.current = () => save(story, chapters)
              dismiss()
            } catch (err) {
              fail(err instanceof Error ? err.message : String(err))
            }
          }}
        >
          <fieldset className="story-form" disabled={!!progress}>
            <div className="row">
              <select aria-label="目标战役" value={target} onChange={(e) => select(e.target.value)}>
                <option value="">新建长篇战役</option>
                {stories
                  .filter((s) => s.campaign)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
              {!existing && (
                <input
                  aria-label="战役名称"
                  maxLength={80}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
              )}
              <button type="button" onClick={() => void scan()}>
                <LuSparkles />
                AI 通读分章
              </button>
            </div>
            <div className="row">
              <h2>
                {cuts.length} 章 · 共 {units.length} {unit}
              </h2>
              <span>起始{unit} · 章名</span>
            </div>
            <div className="story-form story-options">
              {cuts.map((c, i) => {
                const preview = units
                  .find((u) => u.number === c.start)
                  ?.text.trim()
                  .slice(0, 90)
                return (
                  <div key={i} className="chapter-cut">
                    <input
                      type="number"
                      min={units[0]?.number}
                      max={units.at(-1)?.number}
                      aria-label={'第' + (i + 1) + '章起始' + unit}
                      value={c.start || ''}
                      disabled={!i}
                      onChange={(e) => patch(i, { start: Number(e.target.value) })}
                    />
                    <input
                      aria-label={'第' + (i + 1) + '章名称'}
                      title={preview}
                      aria-description={preview}
                      required
                      value={c.name}
                      maxLength={120}
                      onChange={(e) => patch(i, { name: e.target.value })}
                    />
                    <button
                      type="button"
                      title="在本章内拆分"
                      aria-label={'拆分第' + (i + 1) + '章'}
                      onClick={() => insert(i)}
                    >
                      <LuPlus />
                    </button>
                    <button
                      type="button"
                      title="并入上一章"
                      aria-label={'合并第' + (i + 1) + '章到上一章'}
                      disabled={!i}
                      onClick={() => setCuts(cuts.filter((_, j) => i !== j))}
                    >
                      <LuX />
                    </button>
                  </div>
                )
              })}
            </div>
          </fieldset>
          {error && <span role="alert">{error}</span>}
          <div className="row">
            <span>保留原模组，另建 {cuts.length} 个章节。</span>
            {progress ? (
              <button ref={cancel} type="button" onClick={() => request.current?.abort()}>
                {progress} · 取消
              </button>
            ) : (
              <button
                ref={submit}
                style={{ ...goldBtn, marginLeft: 'auto' }}
                disabled={cuts.length < 2}
              >
                创建章节
              </button>
            )}
          </div>
        </form>
      )}
    </PrepDialog>
  )
}
