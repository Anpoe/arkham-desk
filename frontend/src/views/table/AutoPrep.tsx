import { useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { LuSparkles } from 'react-icons/lu'
import { ghostBtn } from '../../components/characters/characterStyles'
import type { Module } from './store'
import PrepDialog from './PrepDialog'
import Panel from './AutoPrepPanel'

export default function AutoPrep({ m }: { m: Module }) {
  const location = useLocation()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(
    () =>
      location.state?.autoPrep === m.id ||
      (location.state?.codex === true &&
        !m.entries.length &&
        new URLSearchParams(location.search).has('new'))
  )
  return (
    <>
      <button ref={trigger} style={ghostBtn} onClick={() => setOpen(true)}>
        <LuSparkles size={15} />
        自主备团
      </button>
      {open && (
        <PrepDialog
          title="自主备团"
          width={540}
          close={() => {
            setOpen(false)
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
          }}
        >
          <Panel m={m} />
        </PrepDialog>
      )}
    </>
  )
}
