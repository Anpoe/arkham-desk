import { requestId } from './tableDraft'
import api from '../../api/client'
import { Outcome, root } from './RollControls'
import { useState } from 'react'
import { LuDices } from 'react-icons/lu'
import type { Result } from './RollControls'
export function Trial({ text, onRoll }: { text: string; onRoll?: (span: string) => void }) {
  const [result, set] = useState<Result>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  async function test() {
    wait(true)
    fail('')
    set(undefined)
    try {
      const rolled = (await api.post(root + '/draw', {
        name: '试抽',
        text,
        request: requestId(),
      })) as Result
      set(rolled)
      onRoll?.(rolled.span)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="rt-primary"
        aria-disabled={busy}
        onClick={() => {
          if (!busy) void test()
        }}
      >
        <LuDices /> 试抽
      </button>
      {error && <span role="alert">{error}</span>}
      {result && <Outcome value={result} />}
    </>
  )
}
