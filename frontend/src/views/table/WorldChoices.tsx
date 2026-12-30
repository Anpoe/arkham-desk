export default function Choices({
  items,
  value,
  set,
}: {
  items: string[]
  value: string
  set: (v: string) => void
}) {
  return (
    <div className="pt-row wd-tabs">
      {items.map((i) => (
        <button key={i} type="button" aria-pressed={value === i} onClick={() => set(i)}>
          {i}
        </button>
      ))}
    </div>
  )
}
