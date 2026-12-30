import { useEffect, useState, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import ConfirmModal from '../components/settings/ConfirmModal'

type Request = Omit<ComponentProps<typeof ConfirmModal>, 'onClose'>

// A confirmation belongs to the exact input that was reviewed. A replacement
// document, permission change or unmount cancels it instead of running stale work.
export default function useConfirmation(input: unknown, enabled = true) {
  const [request, ask] = useState<Request>()
  useEffect(() => {
    ask(undefined)
  }, [input, enabled])
  const dialog =
    enabled &&
    request &&
    createPortal(
      <ConfirmModal
        {...request}
        onClose={() => ask(undefined)}
        onConfirm={() => {
          ask(undefined)
          request.onConfirm()
        }}
      />,
      document.body
    )
  return { ask, dialog }
}
