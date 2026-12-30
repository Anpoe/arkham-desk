import { prepRequestId } from './prepRequestId'
import { useState, useRef } from 'react'
import { useTable } from './store'
import {
  LuImages,
  LuFileText,
  LuMap,
  LuScanEye,
  LuEyeOff,
  LuChevronRight,
  LuArrowLeft,
} from 'react-icons/lu'
import api from '../../api/client'
import useExitPresence from '../../hooks/useExitPresence'
import { ghostBtn, goldBtn } from '../../components/characters/characterStyles'
type Region = {
  title: string
  category: string
  box: number[]
  rotation: number
  evidence: string
  subject: string
  trigger: string
  secret: boolean
  critical: boolean
  spread: boolean
}
type Asset = Region & {
  entries?: string[]
  thumb?: string
  id: string
  version: number
  page: number
  state: string
  reason?: string
}
type Change = { before: Asset; after: Asset; request_id: string; asset: string }
type Report = {
  targets?: Record<string, string>
  can_share?: boolean
  can_edit?: boolean
  assets: Asset[]
  total: number
  proposal?: Change
  undo?: Change
  coverage: [string, { finding: string; unreadable?: boolean }][]
  visual: { total: number; checked: number; used: number; issues: number; hits: number }
}
function region({
  title,
  category,
  box,
  rotation,
  evidence,
  subject,
  trigger,
  secret,
  critical,
  spread,
}: Asset) {
  return { title, category, box, rotation, evidence, subject, trigger, secret, critical, spread }
}
function move([x, y, w, h]: number[], dx: number, dy: number, resize: boolean) {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
  return resize
    ? [x, y, clamp(w + dx, 0.01, 1 - x), clamp(h + dy, 0.01, 1 - y)]
    : [clamp(x + dx, 0, 1 - w), clamp(y + dy, 0, 1 - h), w, h]
}
export default function ImageShelf({ id, onOpen }: { id: string; onOpen: (v: boolean) => void }) {
  const [section, tab] = useState('素材'),
    [chosen, choose] = useState('')
  const drag = useRef<{ x: number; y: number; box: number[]; resize: boolean } | undefined>(
    undefined
  )
  const { savedRevision, refreshSaved } = useTable()
  const [comparison, compare] = useState(0)
  const [original, setOriginal] = useState(false)
  const [mode, setMode] = useState('裁剪')
  const [sharing, share] = useState(''),
    [note, notify] = useState('')
  const path = '/table/prep-tasks/images/' + id + '/'
  const [data, put] = useState<Report>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const [image, set] = useState(''),
    [draft, edit] = useState<Asset>(),
    [offset, page] = useState(0)
  const [open, show] = useState(false),
    mounted = useExitPresence(open)
  async function act(action: string, body: object = {}, start = offset, filter = section) {
    wait(true)
    fail('')
    notify('')
    try {
      if (action === 'preview') {
        const res = (await api.post(path + action, body)) as { data: string }
        set('data:image/jpeg;base64,' + res.data)
        return
      }
      if (action === 'share') {
        const revision = await savedRevision?.(true)
        const res = (await api.post(path + action, { ...body, revision })) as { revision: number }
        await refreshSaved?.(res.revision)
        share('')
        notify('已加入共享资料库 · 未向玩家展示')
      } else if (action !== 'status') await api.post(path + action, body)
      put((await api.post(path + 'shelf', { offset: start, section: filter })) as Report)
      set('')
      choose('')
      tab(filter)
      edit(undefined)
      page(start)
    } catch (e) {
      fail(e instanceof Error ? e.message : '请刷新重试')
    } finally {
      wait(false)
    }
  }
  const active = data?.assets.find((a) => a.id === chosen)
  const change = data?.proposal || data?.undo
  return (
    <>
      <button
        type="button"
        style={ghostBtn}
        aria-expanded={open}
        onClick={() => {
          show(!open)
          onOpen(!open)
          if (!open) void act('status')
        }}
      >
        <LuImages />
        主持图片 · 含剧透
      </button>
      {mounted && (
        <div className="pt-stack prep-delivery" data-open={open} inert={!open}>
          {error && <div role="alert">{error}</div>}
          {busy && <span role="status">读取中…</span>}
          {note && <span role="status">{note}</span>}
          {data && (
            <>
              {!chosen ? (
                <>
                  <div className="prep-switch" role="group" aria-label="图片分类">
                    {(
                      [
                        ['素材', LuImages],
                        ['地图', LuMap],
                        ['待核', LuScanEye],
                        ['逐页', LuFileText],
                        ['忽略', LuEyeOff],
                      ] as const
                    ).map(([name, Icon]) => (
                      <button
                        type="button"
                        key={name}
                        aria-pressed={section === name}
                        disabled={busy}
                        onClick={() => void act('status', {}, 0, name)}
                      >
                        <Icon />
                        {name}
                      </button>
                    ))}
                  </div>
                  <div className="prep-image-cost">
                    已查 {data.visual.checked}/{data.visual.total} 页 · 外发 {data.visual.used} ·
                    复用 {data.visual.hits}
                  </div>
                </>
              ) : (
                <div className="pt-row">
                  <button
                    style={ghostBtn}
                    type="button"
                    onClick={() => {
                      choose('')
                      edit(undefined)
                      set('')
                      share('')
                    }}
                  >
                    <LuArrowLeft />
                    {section}
                  </button>
                  <strong>{active?.title || '原页'}</strong>
                </div>
              )}
              {change && !chosen && data.can_edit && (
                <div className="pt-stack fade-in">
                  <strong>
                    {data.proposal ? '待确认' : '已应用'} · {change.after.title}
                  </strong>
                  {data.proposal && (
                    <>
                      <dl className="prep-image-facts">
                        {(
                          [
                            ['名称', (a: Asset) => a.title],
                            ['类别', (a: Asset) => a.category],
                            [
                              '裁框',
                              (a: Asset) =>
                                a.box.map((n) => +(100 * n).toFixed(2)).join(' / ') + ' %',
                            ],
                            ['方向', (a: Asset) => a.rotation + '°'],
                            [
                              '关联',
                              (a: Asset) =>
                                a.entries?.map((id) => data.targets?.[id] || id).join('、') ||
                                '未关联',
                            ],
                            ['展示条件', (a: Asset) => a.trigger || '未设置'],
                          ] as const
                        ).map(([label, value]) =>
                          value(change.before) !== value(change.after) ? (
                            <div key={label}>
                              <dt>{label}</dt>
                              <dd>
                                <span className="prep-image-cost">{value(change.before)} → </span>
                                {value(change.after)}
                              </dd>
                            </div>
                          ) : null
                        )}
                      </dl>
                      <div className="prep-switch" role="group" aria-label="对比微调结果">
                        {[change.before, change.after].map((a, i) => (
                          <button
                            type="button"
                            key={i}
                            disabled={busy}
                            aria-pressed={!!image && comparison === i}
                            onClick={() => {
                              compare(i)
                              void act('preview', { asset: a.id, version: a.version })
                            }}
                          >
                            {i ? '修改后' : '修改前'}
                          </button>
                        ))}
                      </div>
                      {image && (
                        <div className="prep-image-preview fade-in">
                          <img src={image} alt={comparison ? '修改后' : '修改前'} />
                        </div>
                      )}
                    </>
                  )}
                  <div className="pt-row">
                    {(data.proposal ? ['apply', 'reject'] : ['undo']).map((k) => (
                      <button
                        type="button"
                        style={k === 'apply' ? goldBtn : ghostBtn}
                        key={k}
                        disabled={busy}
                        onClick={() =>
                          void act(k, {
                            request_id: change.request_id,
                            asset: change.asset,
                            version: (data.proposal ? change.before : change.after).version,
                          })
                        }
                      >
                        {k === 'apply' ? '应用' : k === 'reject' ? '拒绝' : '撤销'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {image && chosen && (
                <div className="prep-image-preview fade-in">
                  <img draggable={false} alt="主持素材预览" src={image} />
                  {draft && mode === '裁剪' && !draft.spread && (
                    <button
                      type="button"
                      className="prep-crop-frame"
                      aria-label="移动裁剪范围，方向键移动，按住 Shift 调整尺寸"
                      title="拖动选区移动，拖右下角调整宽高"
                      onPointerDown={(e) => {
                        const r = e.currentTarget.getBoundingClientRect()
                        drag.current = {
                          x: e.clientX,
                          y: e.clientY,
                          box: draft.box,
                          resize: e.clientX > r.right - 26 && e.clientY > r.bottom - 26,
                        }
                        e.currentTarget.setPointerCapture(e.pointerId)
                      }}
                      onPointerMove={(e) => {
                        const d = drag.current
                        if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                        const r = e.currentTarget.parentElement!.getBoundingClientRect()
                        edit({
                          ...draft,
                          box: move(
                            d.box,
                            (e.clientX - d.x) / r.width,
                            (e.clientY - d.y) / r.height,
                            d.resize
                          ),
                        })
                      }}
                      onLostPointerCapture={() => {
                        drag.current = undefined
                      }}
                      onKeyDown={(e) => {
                        if (!e.key.startsWith('Arrow')) return
                        e.preventDefault()
                        edit({
                          ...draft,
                          box: move(
                            draft.box,
                            e.key === 'ArrowLeft' ? -0.002 : e.key === 'ArrowRight' ? 0.002 : 0,
                            e.key === 'ArrowUp' ? -0.002 : e.key === 'ArrowDown' ? 0.002 : 0,
                            e.shiftKey
                          ),
                        })
                      }}
                      style={{
                        left: draft.box[0] * 100 + '%',
                        top: draft.box[1] * 100 + '%',
                        width: draft.box[2] * 100 + '%',
                        height: draft.box[3] * 100 + '%',
                      }}
                    />
                  )}
                </div>
              )}
              {draft && (
                <div className="pt-stack fade-in">
                  <div className="prep-switch" role="group" aria-label="微调内容">
                    {['裁剪', '资料与关联'].map((name) => (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={mode === name}
                        onClick={() => setMode(name)}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                  <div className="pt-stack fade-in" key={mode}>
                    {mode === '裁剪' ? (
                      <>
                        <label className="lb-field">
                          方向
                          <select
                            value={draft.rotation}
                            onChange={(e) => edit({ ...draft, rotation: Number(e.target.value) })}
                          >
                            {[0, 90, 180, 270].map((n) => (
                              <option key={n} value={n}>
                                {n}°
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="auto-limits">
                          {['左边距', '上边距', '宽度', '高度'].map((label, i) => (
                            <label className="lb-field" key={label}>
                              {label} %
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="any"
                                value={+(100 * draft.box[i]).toFixed(4)}
                                onChange={(e) =>
                                  edit({
                                    ...draft,
                                    box: draft.box.map((n, j) =>
                                      i === j ? +e.target.value / 100 : n
                                    ),
                                  })
                                }
                              />
                            </label>
                          ))}
                        </div>
                      </>
                    ) : (
                      <>
                        <label className="lb-field">
                          名称
                          <input
                            value={draft.title}
                            onChange={(e) => edit({ ...draft, title: e.target.value })}
                          />
                        </label>
                        <label className="lb-field">
                          类别
                          <select
                            value={draft.category}
                            onChange={(e) => edit({ ...draft, category: e.target.value })}
                          >
                            {['地图', 'CG', 'NPC立绘', '线索', '怪物', '封面'].map((c) => (
                              <option key={c}>{c}</option>
                            ))}
                          </select>
                        </label>
                        <label className="lb-field">
                          展示条件
                          <input
                            value={draft.trigger}
                            maxLength={200}
                            onChange={(e) => edit({ ...draft, trigger: e.target.value })}
                          />
                        </label>
                        {data.targets && (
                          <label className="lb-field">
                            主关联
                            <select
                              value={draft.entries?.[0] || ''}
                              onChange={(e) =>
                                edit({
                                  ...draft,
                                  entries: e.target.value
                                    ? [
                                        e.target.value,
                                        ...(draft.entries || [])
                                          .slice(1)
                                          .filter((v) => v !== e.target.value),
                                      ]
                                    : [],
                                })
                              }
                            >
                              <option value="">未关联</option>
                              {Object.entries(data.targets).map(([key, name]) => (
                                <option key={key} value={key}>
                                  {name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </>
                    )}
                  </div>
                  <div className="pt-row">
                    <button type="button" style={ghostBtn} onClick={() => edit(undefined)}>
                      取消
                    </button>
                    <button
                      type="button"
                      style={goldBtn}
                      disabled={busy}
                      onClick={() =>
                        void act('propose', {
                          request_id: prepRequestId(),
                          asset: draft.id,
                          version: draft.version,
                          region: region(draft),
                          entries: draft.entries,
                        })
                      }
                    >
                      生成修改预览
                    </button>
                  </div>
                </div>
              )}
              {!chosen && (
                <div key={section + offset} className="prep-image-list fade-in">
                  {!data.total && (
                    <span className="prep-image-cost">
                      {section === '待核' ? '没有待核问题' : '此分类暂无记录'}
                    </span>
                  )}
                  {data.assets.map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      disabled={busy}
                      className="prep-image-item"
                      onClick={() => {
                        set('')
                        setOriginal(false)
                        choose(a.id)
                        void act('preview', { asset: a.id })
                      }}
                    >
                      {a.thumb ? (
                        <img alt="" src={'data:image/jpeg;base64,' + a.thumb} />
                      ) : (
                        <LuImages />
                      )}
                      <span>
                        <strong>{a.title}</strong>
                        <small>
                          {a.category} · 第 {a.page} 页
                          {a.state === '接受'
                            ? a.category === '地图'
                              ? ' · 待地图处理'
                              : ''
                            : ' · ' + a.state}
                        </small>
                      </span>
                      <LuChevronRight />
                    </button>
                  ))}
                  {data.coverage.map(([n, p]) => (
                    <button
                      type="button"
                      className="prep-image-item"
                      key={n}
                      onClick={() => {
                        choose('page' + n)
                        void act('preview', { page: Number(n) })
                      }}
                    >
                      <span>第 {n} 页</span>
                      <span>
                        {p.unreadable ? '待核 · ' : ''}
                        {p.finding}
                      </span>
                      <LuChevronRight />
                    </button>
                  ))}
                </div>
              )}
              {!draft &&
                data.assets
                  .filter((a) => a.id === chosen)
                  .map((a) => (
                    <div key={a.id} className="pt-stack fade-in">
                      <div className="pt-row">
                        <div
                          className="prep-switch prep-image-view"
                          role="group"
                          aria-label="对照来源"
                        >
                          {[false, true].map((raw) => (
                            <button
                              type="button"
                              key={String(raw)}
                              aria-pressed={original === raw}
                              disabled={busy}
                              onClick={() => {
                                setOriginal(raw)
                                void act('preview', raw ? { page: a.page } : { asset: a.id })
                              }}
                            >
                              {raw ? '原页 ' + a.page : '裁图'}
                            </button>
                          ))}
                        </div>
                        {data.can_edit && !data.proposal && (
                          <button
                            type="button"
                            style={ghostBtn}
                            disabled={busy}
                            onClick={() => {
                              share('')
                              setMode('裁剪')
                              setOriginal(true)
                              edit(a)
                              void act('preview', { page: a.page })
                            }}
                          >
                            微调
                          </button>
                        )}
                      </div>
                      <dl className="prep-image-facts">
                        {[
                          ['类别', a.category],
                          [
                            '关联',
                            a.entries
                              ?.map((id) => data.targets?.[id])
                              .filter(Boolean)
                              .join('、'),
                          ],
                          ['画面依据', a.evidence],
                          ['展示条件', a.trigger],
                          ['说明', a.reason],
                        ].map(([label, value]) =>
                          value ? (
                            <div key={label}>
                              <dt>{label}</dt>
                              <dd>{value}</dd>
                            </div>
                          ) : null
                        )}
                      </dl>
                      {data.can_share &&
                        a.state === '接受' &&
                        (sharing === a.id ? (
                          <div className="pt-row prep-share">
                            <span>
                              将复制到共享资料库，其他有权限的用户可以查看。撤销私有裁剪不会撤回副本。
                            </span>
                            <button
                              type="button"
                              style={ghostBtn}
                              disabled={busy}
                              onClick={() => void act('share', { asset: a.id, version: a.version })}
                            >
                              确认共享
                            </button>
                            <button type="button" style={ghostBtn} onClick={() => share('')}>
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            style={ghostBtn}
                            className="prep-share"
                            onClick={() => share(a.id)}
                          >
                            加入共享资料库
                          </button>
                        ))}
                    </div>
                  ))}
              {!chosen && data.total > 20 && (
                <div className="pt-row">
                  {offset > 0 && (
                    <button
                      type="button"
                      style={ghostBtn}
                      onClick={() => void act('status', {}, offset - 20)}
                    >
                      上一组
                    </button>
                  )}
                  {offset + 20 < data.total && (
                    <button
                      type="button"
                      style={ghostBtn}
                      onClick={() => void act('status', {}, offset + 20)}
                    >
                      下一组
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  )
}
