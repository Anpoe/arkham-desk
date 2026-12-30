import { createContext, useContext } from 'react'
import type { Schema } from '../../api'
export type Member = Schema<'Member'>
export type Holding = Schema<'Holding'>
export type PartyAction = { members: Member[]; open?: () => void }
export type PartyControls = { register: (member: Member) => Promise<boolean>; refresh: () => void }
export const PartyActionContext = createContext<((action: PartyAction | null) => void) | null>(null)

export const Crew = createContext<{
  members: Member[]
  register?: (m: Member) => Promise<boolean>
}>({ members: [] })
export function useCrew() {
  return useContext(Crew)
}
export function label(m: Member, all: Member[]) {
  return (
    m.name + (all.some((x) => x.name === m.name && x.id !== m.id) ? ' · ' + m.id.slice(-5) : '')
  )
}
