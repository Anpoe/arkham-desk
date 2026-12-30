import { useState } from 'react'
import type { Module } from './store'
import { type ScenePlan, planIndex, types } from './scenePlans'
import { LuMap, LuSwords } from 'react-icons/lu'
import PlanEditor, { newPlan } from './PlanEditor'

export default function BattleSetup({
  m,
  edit,
  source,
  scene,
  changed,
}: {
  m: Module
  edit: (change: Partial<Module>) => void
  source: string
  scene?: string
  changed?: (dirty: boolean) => void
}) {
  const { plans, media } = planIndex(m)
  const key = source ? 'map:' + source : ''
  const choices = plans.filter(
    (p) =>
      (p.kind === 'battle' || p.kind === 'explore') &&
      (p.media.find((k) => media.get(k)?.kind === 'map') ?? '') === key
  )
  const create = (kind: 'battle' | 'explore') =>
    newPlan(kind, scene || media.get(key)?.entryId, key)
  const [choice, choose] = useState(
    () => choices.find((p) => scene && p.entries.includes(scene))?.id ?? choices[0]?.id ?? ''
  )
  const [draft, start] = useState<ScenePlan>(() => create('battle'))
  const [epoch, reset] = useState(0)
  const [dirty, setDirty] = useState(false)
  const plan = choices.find((p) => p.id === choice) ?? draft
  function report(value: boolean) {
    setDirty(value)
    changed?.(value)
  }
  function switchTo(id: string, kind: 'battle' | 'explore' = 'battle') {
    if (dirty && !window.confirm('未保存的部署修改将丢失，仍要切换吗？')) return
    report(false)
    if (!id) start(create(kind))
    choose(id)
  }
  return (
    <div className="map-deployment fade-in">
      <div className="deployment-heading">
        {plan.kind === 'battle' ? <LuSwords /> : <LuMap />}
        <select
          aria-label="部署方案"
          title="部署方案"
          value={plan.id}
          onChange={(e) => {
            const selected = e.target.selectedOptions[0].dataset.create
            if (selected === 'battle' || selected === 'explore') switchTo('', selected)
            else switchTo(e.target.value)
          }}
        >
          {plan === draft && <option value={plan.id}>新建{types[plan.kind]}</option>}
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {types[p.kind]}
            </option>
          ))}
          <optgroup label="新建方案">
            <option data-create="battle" value="new:battle">
              ＋ 战斗遭遇
            </option>
            <option data-create="explore" value="new:explore">
              ＋ 探索部署
            </option>
          </optgroup>
        </select>
        {dirty && <span role="status">未保存</span>}
      </div>
      <PlanEditor
        key={plan.id + epoch}
        embedded={report}
        m={m}
        initial={plan}
        edit={(patch) => {
          edit(patch)
          const saved = patch.scenePlans?.find((p) => p.id === plan.id)
          choose(saved?.id ?? choices.find((p) => p.id !== plan.id)?.id ?? '')
          start(create('battle'))
        }}
        close={() => {
          report(false)
          reset((n) => n + 1)
        }}
      />
    </div>
  )
}
