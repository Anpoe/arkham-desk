import { createContext, useContext, useLayoutEffect, useState } from 'react'

type Draft = { input: string; channel: string }

// Kept by the account-keyed shell, never by persistent browser storage.
export const PlayDrafts = createContext<Map<string, Draft> | null>(null)

export function usePlayDraft(id: string, initial = '') {
  const drafts = useContext(PlayDrafts)
  const [draft, setDraft] = useState<Draft>(() => drafts?.get(id) ?? { input: initial, channel: '行动' })
  useLayoutEffect(() => {
    if (draft.input) drafts?.set(id, draft)
    else drafts?.delete(id)
  }, [draft, drafts, id])
  function sent() {
    // A late result must not clear newer text in a revisited session.
    if (drafts?.get(id) === draft) drafts.delete(id)
    setDraft((current) => (current === draft ? { ...current, input: '' } : current))
  }
  return {
    ...draft,
    setInput: (input: string) => setDraft((current) => ({ ...current, input })),
    setChannel: (channel: string) => setDraft((current) => ({ ...current, channel })),
    sent,
  }
}
