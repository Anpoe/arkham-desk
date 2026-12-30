import { useEffect, useState } from 'react'
import api from '../../api/client'
import type { TableProp } from './tableProps'

export type Row = {
  key: string
  prompt: string
  id: string
  refs: { id: string; version?: string }[]
  active?: string
  latest?: string
  versions?: string[]
  status?: string
}
type Status = {
  includeWorld: boolean
  enabled: boolean
  allowed: boolean
  scope: string
  limit: number
  spent: number
  items: Row[]
}
async function request(
  module: string,
  branch: string,
  options: Record<string, unknown>,
  signal?: AbortSignal
) {
  return (await api.post('/table/prop-art', { module, branch, ...options }, { signal })) as Status
}

export function useQueue(
  module: string,
  branch: string,
  revision: string,
  active: boolean,
  generate = true
) {
  const [status, set] = useState<Status>()
  const [error, fail] = useState('')
  const [serial, refresh] = useState(0)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    async function tick() {
      try {
        const result = await request(module, branch, {}, signal)
        if (signal.aborted || !result.items) return
        set(result)
        fail('')
        if (!result.allowed || !generate) return
        const next = result.items.find((r) => !r.status)
        if (result.items.some((r) => r.status === 'running'))
          timer = window.setTimeout(() => void tick(), 3000)
        else if (next && result.spent < result.limit) {
          await request(module, branch, { action: 'generate', key: next.key }, signal)
          if (!signal.aborted) timer = window.setTimeout(() => void tick(), 1200)
        }
      } catch {
        if (!signal.aborted) fail('道具生图暂不可用')
      }
    }
    timer = window.setTimeout(() => void tick(), branch ? 0 : 500)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [module, branch, revision, active, serial, generate])
  async function change(options: Record<string, unknown>) {
    try {
      await request(module, branch, options)
      refresh((x) => x + 1)
    } catch (e) {
      fail(e instanceof Error ? e.message : '生图操作失败')
    }
  }
  return { status, change, error }
}

export function usePropArtwork(
  module: string,
  branch: string,
  props: TableProp[],
  scene: string,
  active: boolean,
  selected?: TableProp
) {
  const revision = JSON.stringify([scene, ...props.map((p) => [p.id, p.version ?? p.origin])])
  const { status } = useQueue(
    module,
    branch,
    revision,
    !!props.length && (active || !!selected),
    active
  )
  const row = status?.items.find((r) =>
    r.refs.some(
      (ref) => ref.id === selected?.id && ref.version === (selected?.version ?? selected?.origin)
    )
  )
  return useImage(module, branch, row, false)
}

export function useImage(module: string, branch: string, row: Row | undefined, thumb: boolean) {
  const [picture, set] = useState<{ token: string; src: string }>()
  const token = JSON.stringify([module, branch, row?.key, row?.active])
  const key = row?.key,
    version = row?.active
  useEffect(() => {
    if (!version) return
    const controller = new AbortController()
    void api
      .post(
        '/table/prop-art',
        { action: 'read', module, branch, key, version, thumb },
        { signal: controller.signal }
      )
      .then((data) => {
        if (!controller.signal.aborted) set({ token, src: (data as { src: string }).src })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [token, key, module, branch, thumb, version])
  return picture?.token === token ? picture.src : undefined
}
