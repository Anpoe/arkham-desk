import { ghostBtn } from '../../components/characters/characterStyles'
import { useImage, type Row } from './usePropArt'

export default function Preview({
  module,
  row,
  change,
}: {
  module: string
  row: Row
  change: (o: Record<string, unknown>) => Promise<void>
}) {
  const src = useImage(module, '', row, true)
  return (
    <div className="row art-toolbar">
      {src && <img width={48} height={48} style={{ objectFit: 'contain' }} src={src} alt="" />}
      <span>{row.prompt}</span>
      <span>
        {{ running: '生成中', ready: '已就绪', failed: '生成失败', cancelled: '已取消' }[
          row.status ?? ''
        ] ?? '待生成'}
      </span>
      {row.versions && row.versions.length > 1 && (
        <select
          aria-label={row.prompt + ' 图片版本'}
          value={row.active}
          onChange={(e) => void change({ action: 'select', version: e.target.value, key: row.key })}
        >
          {row.versions.map((v, i) => (
            <option key={v} value={v}>
              第 {row.versions!.length - i} 版
            </option>
          ))}
        </select>
      )}
      {row.latest && row.status !== 'running' && (
        <button
          style={ghostBtn}
          onClick={() => void change({ action: 'retry', key: row.key, version: row.latest })}
        >
          {row.status === 'ready' ? '重绘' : '重试'} · 1 次
        </button>
      )}
    </div>
  )
}
