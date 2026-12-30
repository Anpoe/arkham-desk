import './prepMeter.css'
export default function PrepMeter({ label }: { label: string }) {
  const step = Number(label.match(/^第 (\d+) 步/)?.[1])
  const count = label.match(/(\d+)\s*\/\s*(\d+)/)
  if (!step && !label.startsWith('识别图片')) return null
  const done = count ? Math.max(0, +count[1] - 1) : 0
  return (
    <span className="folio-meter">
      {!!step && (
        <span>
          {['索引', '提取', '整合', '核对', '整理', '骨架'].map((name, i) => (
            <span
              key={name}
              aria-current={i + 1 === step ? 'step' : undefined}
              className={i < step ? 'active' : ''}
            >
              {i + 1 < step ? '✓ ' : ''}
              {name}
            </span>
          ))}
        </span>
      )}
      {count && (
        <span>
          本阶段已完成 {done} / {count[2]}
          <progress aria-label="本阶段已完成" max={+count[2]} value={done} />
        </span>
      )}
    </span>
  )
}
