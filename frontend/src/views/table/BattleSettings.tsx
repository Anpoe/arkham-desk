import { useEffect, useState } from 'react'
import api from '../../api/client'
import type { Schema } from '../../api'
import { normalizeDoc, type RawVttDoc } from '../../components/maps/vtt/useVttDocument'
import type { Deployment } from './scenePlans'
import { field, type Grid, type Point } from './battleGrid'
import { mediaUrl } from '../../api'
import './battle.css'

import { Ground } from './BattleGround'
import './exploration.css'
export default function BattleSettings({
  source,
  dnd,
  grid,
  save,
  unit,
  change,
}: {
  source: string
  dnd: boolean
  grid?: Grid
  save: (g?: Grid) => void
  unit?: Deployment
  change: (u: Partial<Deployment>) => void
}) {
  const [open, toggle] = useState(false)
  const [meta, set] = useState<Schema<'VttAuthoringResponse'> | null>()
  const [brush, paint] = useState<'blocked' | 'cover' | 'rough' | 'erase'>('blocked')
  const [cursor, focus] = useState(0)
  const id = encodeURIComponent(source.slice(4))
  useEffect(() => {
    if (!open) return
    let current = true
    api
      .get('/maps/' + id + '/vtt/authoring')
      .then((r) => {
        if (current) set(r as Schema<'VttAuthoringResponse'>)
      })
      .catch(() => {
        if (current) set(null)
      })
    return () => {
      current = false
    }
  }, [id, open])
  const raw = meta?.data as
    (RawVttDoc & { pixels_per_grid?: number; grid_offset?: Point }) | undefined
  const px = raw?.pixels_per_grid || meta?.grid?.cell_px
  const w = (meta?.pixel_width || 0) / (px || 1),
    h = (meta?.pixel_height || 0) / (px || 1)
  const calibrated = !!px && w >= 1 && h >= 1 && w <= 150 && h <= 150
  function load(walls = false) {
    const doc = raw && normalizeDoc(raw)
    const lines =
      walls && doc
        ? [
            ...doc.line_of_sight,
            ...doc.objects_line_of_sight,
            ...doc.portals.filter((p) => p.closed).map((p) => p.bounds),
          ]
        : []
    const segments = lines.flatMap((l) => l.slice(1).map((p, i) => [l[i].x, l[i].y, p.x, p.y]))
    if (segments.length > 2000 || segments.some((s) => s.some((v) => v < -200 || v > 300))) {
      window.alert('墙线超出战斗网格支持范围，请简化后重试。')
      return
    }
    const dx = (raw?.grid_offset?.x || 0) / (px || 1),
      dy = (raw?.grid_offset?.y || 0) / (px || 1)
    const ox = Math.ceil(dx) - dx,
      oy = Math.ceil(dy) - dy
    const same = grid && grid.w === w && grid.h === h && grid.ox === ox && grid.oy === oy
    if (
      grid?.walls.length &&
      !walls &&
      !window.confirm('重新读取网格将移除方案中的公开墙线，继续吗？')
    )
      return
    if (grid && !same && !window.confirm('校准发生变化，将清除已标注地形。继续吗？')) return
    if (
      walls &&
      !window.confirm('全部墙线、物体轮廓与关闭的通道将对玩家公开。确认地图没有秘密区域？')
    )
      return
    save({
      source,
      vtt: !!meta?.is_vtt,
      w,
      h,
      ox,
      oy,
      unit: grid?.unit ?? (dnd ? '英尺' : '米'),
      scale: grid?.scale ?? (dnd ? 5 : 1),
      mode: grid?.mode ?? (dnd ? 'strict' : 'assist'),
      walls: segments.map((s) => s.map((v, i) => v + Math.ceil(i % 2 ? dy : dx))),
      blocked: same ? grid.blocked : [],
      rough: same ? grid.rough : [],
      cover: same ? grid.cover : [],
    })
  }
  const geo = grid && field(grid)
  function mark(i: number) {
    if (!grid) return
    const next = { ...grid }
    for (const k of ['blocked', 'rough', 'cover'] as const) next[k] = grid[k].filter((n) => n !== i)
    if (brush !== 'erase') next[brush].push(i)
    focus(i)
    save(next)
  }
  return (
    <div className="battle-settings">
      <button type="button" aria-expanded={open} onClick={() => toggle(!open)}>
        战斗规则 · {grid ? (grid.mode === 'strict' ? '严格' : '辅助') : '自由'} {open ? '−' : '＋'}
      </button>
      <div className="atlas-fold" inert={!open}>
        <div>
          <div className="battle-options">
            <div className="battle-tools">
              <button
                type="button"
                disabled={!calibrated}
                title="使用已保存网格，不公开墙线"
                onClick={() => load()}
              >
                读取网格
              </button>
              <button type="button" disabled={!calibrated || !raw} onClick={() => load(true)}>
                公开墙线
              </button>
              {grid && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('清除方案网格和地形，切回自由裁定？')) save()
                  }}
                >
                  改为自由
                </button>
              )}
            </div>
            {!calibrated && open && (
              <span role="status">
                {meta === undefined
                  ? '读取校准…'
                  : meta === null
                    ? '读取失败，请收起后重试'
                    : '请先在地图保存校准，每边支持 1–150 格'}
              </span>
            )}
            {grid && geo && (
              <>
                <div className="battle-fields">
                  <label>
                    规则
                    <select
                      value={grid.mode}
                      onChange={(e) => save({ ...grid, mode: e.target.value as Grid['mode'] })}
                    >
                      <option value="strict">严格</option>
                      <option value="assist">辅助</option>
                    </select>
                  </label>
                  <label>
                    每格
                    <input
                      type="number"
                      min=".01"
                      max="1000"
                      step="any"
                      value={grid.scale}
                      onChange={(e) => {
                        const scale = +e.target.value
                        if (scale >= 0.01 && scale <= 1000) save({ ...grid, scale })
                      }}
                    />
                  </label>
                  <label>
                    单位
                    <select
                      value={grid.unit}
                      onChange={(e) => save({ ...grid, unit: e.target.value as Grid['unit'] })}
                    >
                      {['米', '英尺', '格'].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                </div>
                {unit && (
                  <div className="battle-fields piece-stats">
                    {(['speed', 'reach', 'range', 'spell'] as const).map((k, i) => (
                      <label key={k} title={'当前棋子 · ' + grid.unit}>
                        {['移动力', '触及', '射程', '施法距离'][i]}
                        <input
                          type="number"
                          step="any"
                          min={i ? 0.01 : 0}
                          max="10000"
                          value={unit[k] ?? ''}
                          placeholder={['角色卡', '一格', '主持', '主持'][i]}
                          onChange={(e) => {
                            const n = +e.target.value
                            if (n >= 0 && n <= 10000)
                              change({ [k]: e.target.value === '' || (!n && i) ? undefined : n })
                          }}
                        />
                      </label>
                    ))}
                  </div>
                )}
                <div className="battle-tools">
                  公开地形
                  {(['blocked', 'rough', 'cover', 'erase'] as const).map((k, i) => (
                    <button
                      type="button"
                      key={k}
                      aria-pressed={brush === k}
                      onClick={() => paint(k)}
                    >
                      {['阻挡', '困难', '掩体', '擦除'][i]}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="terrain-pad"
                  aria-label="标注公开地形，方向键选格，回车绘制"
                  onKeyDown={(e) => {
                    const d = (
                      {
                        ArrowLeft: -1,
                        ArrowRight: 1,
                        ArrowUp: -geo.cols,
                        ArrowDown: geo.cols,
                      } as Record<string, number>
                    )[e.key]
                    if (d) {
                      e.preventDefault()
                      e.stopPropagation()
                      focus(Math.min(geo.cols * geo.rows - 1, Math.max(0, cursor + d)))
                    }
                  }}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    mark(
                      e.detail
                        ? geo.cell({
                            x: ((e.clientX - r.left) * 100) / r.width,
                            y: ((e.clientY - r.top) * 100) / r.height,
                          })
                        : cursor
                    )
                  }}
                >
                  <img
                    src={mediaUrl('/maps/' + id + (grid.vtt ? '/vtt/image' : '/file'))}
                    alt="地形底图"
                  />
                  <svg viewBox={geo.viewBox} preserveAspectRatio="none">
                    <Ground grid={grid} />
                    <rect
                      x={cursor % geo.cols}
                      y={Math.floor(cursor / geo.cols)}
                      width={1}
                      height={1}
                      stroke="white"
                      strokeWidth=".06"
                      fill="none"
                    />
                  </svg>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
