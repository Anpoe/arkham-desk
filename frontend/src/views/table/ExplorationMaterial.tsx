import { useEffect, useState } from 'react'
import api from '../../api/client'

export default function Material({
  branch,
  art,
  done,
  disabled,
}: {
  branch: string
  art: string
  done: (v: { art: string; tile: string }) => void
  disabled: boolean
}) {
  const [status, set] = useState('')
  const [pending, wait] = useState<AbortController>()
  const path = '/table/exploration/material'
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result = (await api.post(path, { branch, art })) as {
          tile?: string
          enabled: boolean
          busy: boolean
        }
        if (disposed) return
        if (result.tile) done({ art, tile: result.tile })
        else if (result.busy) {
          set('绘制中')
          timer = setTimeout(() => void read(), 2500)
        } else if (result.enabled) set('补绘')
      } catch {
        if (!disposed) set('')
      }
    }
    void read()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [art, branch, done])
  async function draw() {
    if (pending) {
      pending.abort()
      return
    }
    if (
      !window.confirm(
        '仅发送“水彩石砖地面”到绘图服务，生成一张图，可能计费。可取消等待，服务商仍可能收费。继续吗？'
      )
    )
      return
    const controller = new AbortController()
    wait(controller)
    try {
      const result = (await api.post(
        path,
        { branch, art, approved: true },
        { signal: controller.signal }
      )) as { tile: string }
      if (!controller.signal.aborted) done({ art, tile: result.tile })
    } catch {
      set(controller.signal.aborted ? '补绘' : '补绘失败，重试')
    } finally {
      wait(undefined)
    }
  }
  return status ? (
    <button disabled={!pending && (disabled || status === '绘制中')} onClick={() => void draw()}>
      {pending ? '取消补绘' : status}
    </button>
  ) : null
}
