import { createContext } from 'react'

// Only the GM editor supplies this overlay. Public previews never receive a
// scene surface or the other drafts sharing it.
export const SceneSurface = createContext<{
  target: HTMLDivElement | null
  source: string
  active: boolean
  viewFrom: (point: { x: number; y: number }) => void
  geometry: boolean
  showGeometry: (show: boolean) => void
} | null>(null)
