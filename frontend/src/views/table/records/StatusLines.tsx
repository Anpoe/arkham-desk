import type { ReactNode } from 'react'
import { LuArrowRight } from 'react-icons/lu'

export function StatusLines({ text, render }: { text: string; render: (v: string) => ReactNode }) {
  return text.split('\n').map((line, i) => {
    const change = line.match(/^(.+?) · (.+) (—|-?\d+(?:\.\d+)?) → (-?\d+(?:\.\d+)?)$/)
    if (change) {
      const [, name, key, prev, now] = change
      const delta = Number((Number(now) - Number(prev)).toPrecision(12))
      return (
        <div className="record-change" key={i}>
          {render(name)}
          <span className="record-kind">{key}</span>
          <span className="record-values">
            {prev}
            <LuArrowRight aria-label="变为" />
            <strong>{now}</strong>
            {!!delta && (
              <span className={delta > 0 ? 'gain' : 'loss'}>
                {delta > 0 ? '+' : ''}
                {delta}
              </span>
            )}
          </span>
        </div>
      )
    }
    const item = line.match(/^(获得|移除) (.+)$/)
    const known = line.match(/^(.{1,12}) · (.+)$/)
    if (item || known) {
      const [, label, value] = (item ?? known)!
      return (
        <div className="record-change" key={i}>
          <span className={'record-kind ' + (item ? (label === '获得' ? 'gain' : 'loss') : '')}>
            {label}
          </span>
          {render(value)}
        </div>
      )
    }
    return <div key={i}>{render(line) || <br />}</div>
  })
}
