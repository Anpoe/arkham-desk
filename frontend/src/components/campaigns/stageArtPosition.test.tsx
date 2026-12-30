import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useArtPosition, type FocusPoint } from './stageArtPosition'

function Preview({ save, pick }: { save: (p: FocusPoint) => void; pick: () => void }) {
  const handlers = useArtPosition(save, pick)
  return (
    <button {...handlers}>
      <img alt="harbor" style={{ objectPosition: '50% 50%' }} />
    </button>
  )
}

function setup() {
  const save = vi.fn()
  const pick = vi.fn()
  render(<Preview save={save} pick={pick} />)
  const button = screen.getByRole('button')
  const img = screen.getByRole('img')
  Object.defineProperties(button, {
    clientWidth: { value: 400 },
    clientHeight: { value: 200 },
    setPointerCapture: { value: vi.fn() },
  })
  Object.defineProperties(img, {
    naturalWidth: { value: 800 },
    naturalHeight: { value: 800 },
    clientHeight: { value: 200 },
  })
  function pointer(type: string, y: number) {
    const e = new MouseEvent(type, { bubbles: true, clientX: 100, clientY: y })
    Object.defineProperties(e, { pointerId: { value: 1 }, isPrimary: { value: true } })
    fireEvent(button, e)
  }
  return { button, img, pointer, pick, save }
}

describe('scene art', () => {
  it('distinguishes a click from a drag and saves once on release', () => {
    const { button, pointer, pick, save } = setup()
    pointer('pointerdown', 100)
    pointer('pointermove', 103)
    pointer('pointerup', 103)
    fireEvent.click(button, { detail: 1 })
    expect(pick).toHaveBeenCalledTimes(1)
    pointer('pointerdown', 100)
    pointer('pointermove', 60)
    expect(save).not.toHaveBeenCalled()
    pointer('pointerup', 60)
    fireEvent.click(button, { detail: 1 })
    expect(save).toHaveBeenCalledExactlyOnceWith({ x: 50, y: 70 })
    expect(pick).toHaveBeenCalledTimes(1)
  })
  it('clamps to the edge and restores the start when cancelled', () => {
    const { img, pointer, save } = setup()
    pointer('pointerdown', 100)
    pointer('pointermove', 350)
    expect(img.style.objectPosition).toBe('50% 0%')
    pointer('pointercancel', 350)
    expect(img.style.objectPosition).toBe('50% 50%')
    expect(save).not.toHaveBeenCalled()
  })
})
