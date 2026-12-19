import { LuClock, LuLock, LuBookOpen } from 'react-icons/lu'
import type { Entry } from '../store'

export function RecordMeta({ entry: e }: { entry: Entry }) {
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
      {!!e.page && (
        <span>
          <LuBookOpen />第 {e.page} 页
        </span>
      )}
    </div>
  )
}
