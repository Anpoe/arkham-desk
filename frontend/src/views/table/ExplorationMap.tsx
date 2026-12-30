import { useId, useState } from 'react'
import Material from './ExplorationMaterial'
import { LuMap, LuChevronDown } from 'react-icons/lu'
import { AtlasCanvas, type PlayerMap, type Edge } from './AtlasCanvas'
export type { PlayerMap } from './AtlasCanvas'
const kinds: Record<string, string> = {
  door: '门',
  path: '通道',
  stairs: '楼梯',
  window: '窗',
  wall: '墙',
}
export default function ExplorationMap({
  branch,
  map,
  choose,
  disabled,
}: {
  branch?: string
  map: PlayerMap
  choose: (text: string) => void
  disabled: boolean
}) {
  const [open, toggle] = useState(true)
  const [selection, select] = useState('')
  const active =
    map.rooms.find((r) => r.id === selection) ?? map.rooms.find((r) => r.id === map.current)!
  const links = map.links.filter(
    (d) => d.a === map.current && d.name !== undefined && d.opened !== undefined
  )
  const [edge, setEdge] = useState('')
  const door = links.find((d) => d.id === edge) ?? links.find((d) => d.b === active.id) ?? links[0]
  const name = (d: Edge) =>
    kinds[d.kind] +
    ' ' +
    (links.indexOf(d) + 1) +
    (d.name ? ' · ' + d.name : '') +
    (d.locked ? ' · 上锁' : d.opened ? ' · 开启' : '')
  const id = useId()
  const current = map.rooms.find((r) => r.id === map.current)
  const art = current?.art
  const [material, setMaterial] = useState<{ art: string; tile: string }>()
  const display =
    art && material?.art === art
      ? { ...map, rooms: map.rooms.map((r) => (r === current ? { ...r, tile: material.tile } : r)) }
      : map
  return (
    <section className="atlas">
      <button
        className="atlas-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => toggle(!open)}
      >
        <LuMap />
        <span>
          {active.name} · {active.floor} 层{active.visible ? '' : ' · 记忆'}
        </span>
        <LuChevronDown />
      </button>
      <div id={id} className="atlas-fold" inert={!open}>
        <div>
          <AtlasCanvas
            map={selection ? { ...display, focus: active.id } : display}
            select={(v) => {
              select(v)
              setEdge('')
            }}
          />
          <div className="atlas-bar">
            <select
              aria-label="已知区域"
              value={active.id}
              onChange={(e) => {
                select(e.target.value)
                setEdge('')
              }}
            >
              {map.rooms.map((r, i) => (
                <option key={r.id} value={r.id}>
                  {i + 1} · {r.floor} 层 · {r.name}
                  {r.id === map.current ? '（当前位置）' : ''}
                </option>
              ))}
            </select>
            {door && (
              <select
                aria-label="附近出入口"
                value={door.id}
                onChange={(e) => setEdge(e.target.value)}
              >
                {links.map((d) => (
                  <option key={d.id} value={d.id}>
                    {name(d)}
                  </option>
                ))}
              </select>
            )}
            {branch && art && active.id === map.current && material?.art !== art && (
              <Material
                key={art}
                art={art}
                branch={branch}
                done={setMaterial}
                disabled={disabled}
              />
            )}
            <button disabled={disabled} onClick={() => choose('我观察' + active.name)}>
              观察
            </button>
            {door && door.kind !== 'window' && (
              <button
                disabled={disabled}
                onClick={() =>
                  choose(
                    '我尝试' +
                      (door.canMove ? '通过' : door.locked ? '开锁' : '打开') +
                      '「' +
                      name(door) +
                      '」'
                  )
                }
              >
                {door.canMove ? '通过' : door.locked ? '开锁' : '打开'}
              </button>
            )}
          </div>
          <div className="atlas-caption">
            {[
              active.mark,
              ...map.tokens
                .filter((t) => t.room === active.id)
                .map((t) => t.name + (t.current ? ' · 行动中' : '')),
              ...(active.furniture ?? []).map((f) => f.name),
              map.scale ? '每格 ' + map.scale + ' ' + map.unit : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
      </div>
    </section>
  )
}
