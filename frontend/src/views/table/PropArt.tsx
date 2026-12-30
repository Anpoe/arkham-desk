import Preview from './PropPreview'
import { useQueue } from './usePropArt'
import { useState } from 'react'
import { ghostBtn } from '../../components/characters/characterStyles'

export default function PropArt({ module, revision }: { module: string; revision: string }) {
  const { status, change, error } = useQueue(module, '', revision, true)
  const [limit, setLimit] = useState<number>()
  const [world, setWorld] = useState<boolean>()
  const [scope, setScope] = useState<string>()
  if (!status) return error ? <span role="status">{error}</span> : null
  const setting = scope ?? status.scope
  const includeWorld = world ?? status.includeWorld
  const budget = limit ?? (status.limit || 1)
  const pending = status.items.filter((r) => !r.status).length
  return (
    <section className="prop-generation" aria-label="道具生图">
      <div className="row art-toolbar">
        <strong title="只发送公开名称、类别和外观，使用独立的图像服务。">道具生图</strong>
        {status.enabled ? (
          <>
            <select
              aria-label="自动生成范围"
              value={setting}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="off">关闭</option>
              <option value="prep">备团</option>
              <option value="play">游玩</option>
              <option value="both">备团和游玩</option>
            </select>
            <label className="row">
              <input
                type="checkbox"
                checked={includeWorld}
                onChange={(e) => setWorld(e.target.checked)}
              />
              含人物、怪物、场景和线索
            </label>
            <label title="当前模组累计请求次数，失败的外部请求也占用额度">
              请求上限{' '}
              <input
                type="number"
                min={1}
                style={{ width: 76 }}
                value={budget}
                onChange={(e) => setLimit(Number(e.target.value))}
              />
            </label>
            <span>已用 {status.spent} 次</span>
            <button
              style={ghostBtn}
              disabled={
                setting !== 'off' && (!Number.isSafeInteger(budget) || budget <= status.spent)
              }
              onClick={() =>
                void change({
                  action: 'configure',
                  scope: setting,
                  includeWorld,
                  limit: setting === 'off' ? 0 : budget,
                })
              }
            >
              {setting === 'off' ? '关闭并取消' : '授权并保存'}
            </button>
          </>
        ) : (
          <span title="桌面服务未配置 ARKHAM_PROP_IMAGE_KEY">服务未配置</span>
        )}
      </div>
      {setting !== 'off' && (
        <p>
          将向 OpenAI 发送所选类别的公开名称和外观。当前待生成 {pending}{' '}
          张，费用按实际请求计，无法准确预估。
        </p>
      )}
      {error && <div role="alert">{error}</div>}
      {status.enabled &&
        setting !== 'off' &&
        status.items.map((row) => (
          <Preview key={row.key} module={module} row={row} change={change} />
        ))}
    </section>
  )
}
