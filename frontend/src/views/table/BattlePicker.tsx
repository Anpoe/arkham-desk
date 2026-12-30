import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api from '../../api/client'
import type { Module } from './store'
import PrepDialog from './PrepDialog'
import { LuChevronRight } from 'react-icons/lu'
import './prep.css'
import './scenePlans.css'
import './sceneDesk.css'

export default function BattlePicker({
  id,
  title,
  close,
}: {
  id: string
  title: string
  close: () => void
}) {
  const [modules, set] = useState<Module[]>()
  const [error, fail] = useState(false)
  const navigate = useNavigate()
  useEffect(() => {
    let live = true
    void api
      .get('/table/library')
      .then((r) => {
        if (live) set((r as { modules: Module[] }).modules)
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [])
  const linked = (m: Module) =>
    [...(m.assets ?? []), ...(m.resources ?? [])].some((a) => a.kind === 'map' && a.id === id)
  return (
    <PrepDialog title="战斗部署 · 选择备团模组" width={500} close={close}>
      <div className="kit-form">
        {error ? (
          <span role="alert">读取备团模组失败，请重新打开。</span>
        ) : !modules ? (
          '正在读取…'
        ) : !modules.length ? (
          '请先创建备团模组'
        ) : null}
        {modules
          ?.slice()
          .sort((a, b) => Number(linked(b)) - Number(linked(a)))
          .map((m) => (
            <button
              type="button"
              key={m.id}
              className="scene-rail-btn"
              onClick={() =>
                navigate(
                  '/prep?' + new URLSearchParams({ module: m.id, deploy: id, mapTitle: title })
                )
              }
            >
              {m.title}
              <small>{linked(m) ? '已关联' : '保存时关联'}</small>
              <LuChevronRight />
            </button>
          ))}
      </div>
    </PrepDialog>
  )
}
