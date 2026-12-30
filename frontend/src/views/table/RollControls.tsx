import { useState, useEffect } from 'react'
import api from '../../api/client'
import './rollTables.css'
export type Sheet = { id: string; name: string; text: string; version: number; category: string }
export type Choice = Pick<Sheet, 'name' | 'text'> & { source: string }
export type Result = {
  span: string
  result: string
  note: string
  rolls: { formula: string; values: number[]; total: number }[]
}
export type Receipt = Result & { name: string; source: string; time: string; request: string }
type Library = { tables: Sheet[]; history: Receipt[] }
export const root = '/table/roll-tables'

export function useLibrary(campaign = '') {
  const [data, set] = useState<Library>()
  const [error, fail] = useState('')
  const [revision, reload] = useState(0)
  useEffect(() => {
    let active = true
    fail('')
    api
      .get(root + '?campaign=' + encodeURIComponent(campaign))
      .then((value) => {
        if (active) set(value as Library)
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
    }
  }, [campaign, revision])
  return {
    data,
    refresh: () => reload((n) => n + 1),
    status: error ? (
      <div role="alert">
        {error}{' '}
        <button type="button" onClick={() => reload((n) => n + 1)}>
          重试
        </button>
      </div>
    ) : !data ? (
      <span role="status">载入中…</span>
    ) : null,
  }
}

export function Outcome({ value }: { value: Result }) {
  return (
    <div className="rt-result" role="status">
      <b>{value.rolls[0].total}</b>
      <strong>{value.result}</strong>
      <small>
        {value.rolls
          .map(
            (r, i) =>
              r.formula +
              (r.values.length > 1 ? ' (' + r.values.join(' + ') + ')' : '') +
              (i ? ' = ' + r.total : '')
          )
          .join(' · ')}{' '}
        · 命中 {value.span}
      </small>
      {value.note && <span>{value.note}</span>}
    </div>
  )
}
