export default function TeamStatGroup({
  label,
  entries,
}: {
  label: string
  entries: [string, number][]
}) {
  if (!entries.length) return null
  return (
    <div className="team-group">
      <h4>{label}</h4>
      <dl>
        {entries.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
