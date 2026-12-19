export function StatStrip({ stats }: { stats: [string, number][] }) {
  return (
    <span className="record-stats">
      {stats.map(([k, v]) => (
        <span key={k}>
          {k}
          <strong>{v}</strong>
        </span>
      ))}
    </span>
  )
}
