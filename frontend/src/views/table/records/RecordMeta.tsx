import { LuClock, LuLock, LuBookOpen } from 'react-icons/lu'
import type { Entry } from '../store'

function allPages(e: Entry): number[] {
  const nums = new Set<number>()
  if (e.page) nums.add(e.page)
  for (const p of e.pages ?? []) if (p) nums.add(p)
  for (const s of e.sources ?? []) if (s.page) nums.add(s.page)
  for (const m of (e.text ?? '').matchAll(/【第\s*(\d+)\s*页】/g)) {
    const n = Number(m[1])
    if (n > 0) nums.add(n)
  }
  return [...nums].sort((a, b) => a - b)
}

export function RecordMeta({ entry: e }: { entry: Entry }) {
  const pages = allPages(e)
  return (
    <div className="record-meta">
      <span className="record-kind">{e.kind}</span>
      {e.when && (
        <span>
          <LuClock />
          {e.when}
        </span>
      )}
      {e.secret && (
        <span>
          <LuLock />
          主持人可见
        </span>
      )}
      {!!pages.length && (
        <span>
          <LuBookOpen />第 {pages.join('、')} 页
        </span>
      )}
    </div>
  )
}
