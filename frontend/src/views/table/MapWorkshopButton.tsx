import { useState } from 'react'
import { LuMap } from 'react-icons/lu'
import { ghostBtn } from '../../components/characters/characterStyles'
import type { Module } from './store'
import { Workshop } from './MapWorkshop'
import PrepDialog from './PrepDialog'
export default function MapWorkshop({
  m,
  edit,
  initial,
  scene,
  compact = false,
}: {
  m: Module
  edit: (v: Partial<Module>) => void
  initial?: string
  scene?: string
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  return (
    <>
      <button
        type="button"
        style={compact ? undefined : ghostBtn}
        title="部署棋子、编辑探索区域和 VTT 墙线"
        onClick={() => setOpen(true)}
      >
        <LuMap />
        编辑地图
      </button>
      {open && (
        <PrepDialog
          title="编辑地图"
          close={() => {
            if (!dirty || window.confirm('未保存的地图修改将丢失，仍要关闭吗？')) {
              setDirty(false)
              setOpen(false)
            }
          }}
          width={1440}
        >
          <Workshop scene={scene} changed={setDirty} m={m} edit={edit} initial={initial} />
        </PrepDialog>
      )}
    </>
  )
}
