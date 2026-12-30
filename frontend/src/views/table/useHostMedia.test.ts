import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useHostMedia, visibleArt } from './useHostMedia'
import type { Module, State } from './store'

const state: State = { scene: '钟楼', known: [], goals: [], actors: [], time: '' }
const m: Module = {
  id: 'm', title: '雾港', system: 'coc',
  entries: [
    { id: 'e', name: '钟楼', kind: '场景', text: '' },
    { id: 's', name: '钟楼', kind: '场景', text: '', secret: true },
  ],
  assets: [
    { id: 'a', title: '外观', kind: 'map', entryId: 'e', public: true },
    { id: 'b', title: '地下室', kind: 'map', entryId: 's', public: true },
    { id: 'c', title: '楼梯', kind: 'map', entryId: 'e', public: false },
  ],
  resources: [{ id: 'rain', title: '雨声', kind: 'audio' }],
}

afterEach(() => vi.unstubAllGlobals())

it('stops each channel independently and never repeats one-shots on replay or unmute', () => {
  const report = vi.fn()
  const play = vi.fn()
  const pause = vi.fn()
  vi.stubGlobal('Audio', class extends EventTarget {
    loop = false
    constructor(public src: string) { super() }
    async play() { play(this.src, this.loop) }
    pause() { pause(this.src) }
    load() {}
    removeAttribute() {}
  })
  const moduleWithSound: Module = { ...m, resources: ['rain', 'score', 'knock', 'bell'].map(id =>
    ({ kind: 'audio', id, title: id })) }
  const { result, unmount } = renderHook(() => useHostMedia(moduleWithSound, state, true, report))
  const cue = { scene: state.scene, event: 'e', media: { audio: 'rain', music: 'score', effect: 'knock', prompt: 'bell' } }
  act(() => result.current.connect(true))
  act(() => result.current.apply(cue))
  expect(play.mock.calls.map(call => call[1])).toEqual([true, true, false, false])
  act(() => result.current.apply({ scene: state.scene, event: 'next', media: { music: null } }))
  expect(pause).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/score/'))
  act(() => result.current.apply(cue))
  expect(play).toHaveBeenCalledTimes(4)
  act(() => result.current.apply({ ...cue, event: 'again', media: { effect: 'knock' } }))
  expect(play).toHaveBeenCalledTimes(5)
  act(() => result.current.toggle())
  act(() => result.current.apply({ ...cue, event: 'muted', media: { prompt: 'bell' } }))
  act(() => result.current.toggle())
  expect(play).toHaveBeenCalledTimes(6)
  expect(play).toHaveBeenLastCalledWith(expect.stringContaining('/rain/'), true)
  unmount()
  expect(pause).toHaveBeenCalledTimes(6)
})

it('keeps maps hidden when a scene name or entry ID is ambiguous', () => {
  const copy = { ...m, entries: [...m.entries, { ...m.entries[0], id: 'second' }] }
  expect(visibleArt(copy, state)).toEqual([])
  const known = { ...state, known: [m.entries[0]] }
  expect(visibleArt(copy, known).map(a => a.id)).toEqual(['a'])
  copy.entries.push({ ...m.entries[0], secret: true })
  expect(visibleArt(copy, known)).toEqual([])
})

it('filters private images and old scenes even if a cue arrives late', () => {
  expect(visibleArt(m, state).map(a => a.id)).toEqual(['a'])
  expect(visibleArt(m, { ...state, scene: '钟楼附近' })).toEqual([])
  const { result } = renderHook(() => useHostMedia(m, state, true, vi.fn()))
  act(() => result.current.apply({ scene: '旧宅', media: { image: 'a' } }))
  expect(result.current.image).toBeUndefined()
})

it('keeps mute across scene changes, stops cleanly, and ignores playback failures after leaving', async () => {
  const report = vi.fn()
  const play = vi.fn().mockResolvedValue(undefined)
  const pause = vi.fn()
  vi.stubGlobal('Audio', class extends EventTarget {
    play = play
    pause = pause
    load() {}
    removeAttribute() {}
  })
  const { result, rerender } = renderHook(
    (active) => useHostMedia(m, state, active, report), { initialProps: true }
  )
  const cue = { scene: state.scene, media: { audio: 'rain' } }
  act(() => result.current.apply(cue))
  expect(play).not.toHaveBeenCalled()
  act(() => result.current.connect(true))
  act(() => result.current.apply(cue))
  expect(play).toHaveBeenCalledOnce()
  act(() => result.current.toggle())
  expect(pause).toHaveBeenCalledOnce()
  act(() => result.current.apply({ scene: '桥' }))
  act(() => result.current.apply(cue))
  expect(play).toHaveBeenCalledOnce()
  play.mockRejectedValueOnce(new Error('blocked'))
  await act(async () => result.current.toggle())
  expect(report).toHaveBeenCalledOnce()
  act(() => result.current.apply({ scene: state.scene, media: { audio: null } }))
  let reject!: () => void
  play.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
  act(() => result.current.apply(cue))
  rerender(false)
  await act(async () => reject())
  expect(report).toHaveBeenCalledOnce()
  expect(pause).toHaveBeenCalledTimes(3)
})
