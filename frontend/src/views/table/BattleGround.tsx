import { field, type Grid } from './battleGrid'
export function Ground({ grid }: { grid: Grid }) {
  const { cols } = field(grid)
  return (
    <>
      {(['blocked', 'rough', 'cover'] as const).map((k) => (
        <g key={k} className={'land-' + k}>
          {grid[k].map((i) => (
            <rect key={i} x={i % cols} y={Math.floor(i / cols)} width={1} height={1} />
          ))}
        </g>
      ))}
      {grid.walls.map(([x, y, u, v], i) => (
        <line key={i} x1={x} y1={y} x2={u} y2={v} stroke="var(--danger)" strokeWidth={0.08} />
      ))}
    </>
  )
}
