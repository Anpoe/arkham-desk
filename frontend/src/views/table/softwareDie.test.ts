import { expect, it, vi } from 'vitest'
import { paint, mineral } from './dieModel'
import { softwareDie } from './softwareDie'
vi.mock('./metalDie', () => ({ metalDie: () => false }))
vi.mock('./softwareDie', () => ({ softwareDie: vi.fn() }))

it('keeps the same material and model during rolling and settling without WebGL', () => {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    fillRect: vi.fn(),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  Object.defineProperty(mineral, 'complete', { value: true, configurable: true })
  Object.defineProperty(mineral, 'naturalWidth', { value: 512, configurable: true })
  try {
    const die = { sides: 12, value: 6 }
    for (const spin of [4, 1, 0])
      paint(ctx, die, 58, spin, 0.13, 0, true, undefined, spin ? 'moving' : 'settled')
    const calls = vi.mocked(softwareDie).mock.calls
    expect(calls.map((call) => call[8])).toEqual([false, false, true])
    for (const call of calls) {
      expect(call[2]).toBe(calls[0][2])
      expect(call[7]).toBe(calls[0][7])
      expect(call[5]).toBe(5)
    }
    expect(calls[0][3].angleTo(calls[1][3])).toBeGreaterThan(0.1)
  } finally {
    Reflect.deleteProperty(mineral, 'complete')
    Reflect.deleteProperty(mineral, 'naturalWidth')
    context.mockRestore()
  }
})
