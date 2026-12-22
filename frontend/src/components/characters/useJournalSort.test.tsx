import { it, vi, expect } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { useJournalSort, moveItem } from './useJournalSort'

it('long press moves groups, only entry handles drag immediately', () => {
  vi.useFakeTimers()
  try {
    const move = vi.fn()
    function Test() {
      const ref = useJournalSort(false, move)
      return (
        <div ref={ref}>
          <details open data-group="a">
            <summary>A</summary>
            <article data-entry="x">
              X<button data-journal-handle>Move</button>
            </article>
            <article data-entry="y">Y</article>
          </details>
          <details data-group="b">
            <summary>B</summary>
          </details>
        </div>
      )
    }
    const { getByText } = render(<Test />)
    fireEvent.mouseDown(getByText('A'))
    vi.advanceTimersByTime(410)
    fireEvent.mouseMove(window, { clientY: 20 })
    fireEvent.mouseUp(window)
    expect(move).toHaveBeenCalledWith(null, 'a', 'b')
    const start = () =>
      fireEvent.touchStart(getByText('X'), { touches: [{ clientX: 0, clientY: 0 }] })
    const drag = () => fireEvent.touchMove(window, { touches: [{ clientX: 0, clientY: 20 }] })
    start()
    drag()
    vi.advanceTimersByTime(410)
    fireEvent.touchEnd(window)
    expect(move).toHaveBeenCalledTimes(1)
    fireEvent.touchStart(getByText('Move'), { touches: [{ clientX: 0, clientY: 0 }] })
    drag()
    fireEvent.touchEnd(window)
    expect(move).toHaveBeenLastCalledWith('a', 'x', 'y')
    expect(moveItem([{ id: 'x' }, { id: 'y' }], 'x', 'y')).toEqual([{ id: 'y' }, { id: 'x' }])
  } finally {
    vi.useRealTimers()
  }
})
