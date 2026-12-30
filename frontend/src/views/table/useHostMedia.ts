import { useEffect, useRef, useState } from 'react'
import { mediaUrl } from '../../api'
import type { Module, State } from './store'
import type { MediaCue } from './useCodexHost'

export function visibleArt(m: Module, state: State) {
  const scenes = m.entries.filter(e =>
    state.scene && !e.secret && e.kind === '场景' && e.name === state.scene
  )
  const current = scenes.length === 1 ? scenes[0] : undefined
  const entries = new Map<string, Module['entries'][number] | undefined>()
  for (const entry of m.entries) {
    if (entry.id) entries.set(entry.id, entries.has(entry.id) ? undefined : entry)
  }
  const known = new Set(state.known.filter(k => !k.secret).map(k => k.id))
  return (m.assets ?? []).filter((a) => {
    if (a.kind === 'map' && (m.mapVersion || state.exploration)) return false
    if (!a.public || !a.entryId || !['map', 'gallery'].includes(a.kind) ||
        !/^[\w-]{1,128}$/.test(a.id) || a.id.startsWith('draft-')) return false
    const entry = entries.get(a.entryId)
    return entry && !entry.secret && (entry === current || known.has(entry.id))
  })
}

type Selection = MediaCue & {
  scene: string
  allowed: boolean
  muted: boolean
  effectEvent?: string
  promptEvent?: string
}

function useChannel(id: string | undefined, scene: string, report: (text: string) => void,
  volume: number, event?: string) {
  useEffect(() => {
    if (!id) return
    const element = new Audio(mediaUrl('/audio/' + encodeURIComponent(id) + '/file'))
    let current = true
    element.volume = volume
    element.loop = !event
    function failed() {
      if (current) report('场景音频未能播放，冒险可以继续。')
      current = false
    }
    element.addEventListener('error', failed)
    void element.play().catch(failed)
    return () => {
      current = false
      element.removeEventListener('error', failed)
      element.pause()
      element.removeAttribute('src')
      element.load()
    }
  }, [id, scene, volume, event, report])
}

export function useHostMedia(m: Module, state: State, active: boolean, report: (text: string) => void) {
  const [selection, set] = useState<Selection>({ scene: '', allowed: false, muted: false })
  const audio = (m.resources ?? []).filter((a) => a.kind === 'audio' && /^[\w-]{1,128}$/.test(a.id))
  const here = active && selection.scene === state.scene
  const track = (id?: string | null) => here && selection.allowed && !selection.muted
    ? audio.find(a => a.id === id)?.id : undefined
  const played = useRef(new Set<string>())
  useChannel(track(selection.audio), state.scene, report, 0.25)
  useChannel(track(selection.music), state.scene, report, 0.18)
  useChannel(selection.effectEvent ? track(selection.effect) : undefined,
    state.scene, report, 0.25, selection.effectEvent)
  useChannel(selection.promptEvent ? track(selection.prompt) : undefined,
    state.scene, report, 0.2, selection.promptEvent)

  function connect(allowed: boolean) {
    set({ scene: state.scene, allowed, muted: false })
  }
  function apply({ scene, media, event }: { scene: string; media?: MediaCue; event?: string }) {
    if (event && played.current.has(event)) return
    if (event) played.current.add(event)
    set(old => {
      const next = old.scene === scene ? old : { scene, allowed: old.allowed, muted: old.muted }
      const once = (id: string | null | undefined, prior?: string) => {
        if (id === undefined) return prior
        return id && !old.muted && old.allowed ? event : undefined
      }
      return {
        ...next, ...media,
        deployment: media?.image === undefined ? next.deployment : media.deployment,
        effectEvent: once(media?.effect, next.effectEvent),
        promptEvent: once(media?.prompt, next.promptEvent),
      }
    })
  }
  return {
    connect, apply,
    skip: () => set(old => ({...old, effectEvent:undefined,promptEvent:undefined})) ,
    hasAudio: !!audio.length,
    controls: active && selection.allowed,
    muted: selection.muted,
    toggle: () => set(old => ({ ...old, muted: !old.muted, effectEvent: undefined, promptEvent: undefined })),
    deployment: here ? selection.deployment : undefined,
    image: here ? selection.image : undefined,
  }
}
