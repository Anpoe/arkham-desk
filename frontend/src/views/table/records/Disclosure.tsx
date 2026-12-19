export function Disclosure({ value }: { value: string }) {
  return (
    <ul className="record-track">
      {value
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line, i) => {
          const rule = line.trim().match(/^\[([^\]]+)\]\s*(.+?)\s*→\s*(.+)$/)
          return (
            <li key={i}>
              {rule ? (
                <>
                  <div className="record-trigger">
                    <span className={rule[1] === '直接' ? 'record-kind direct' : 'record-kind'}>
                      {rule[1]}
                    </span>
                    <strong>{rule[2]}</strong>
                  </div>
                  <div className="record-copy">{rule[3]}</div>
                </>
              ) : (
                <div className="record-copy">{line}</div>
              )}
            </li>
          )
        })}
    </ul>
  )
}
