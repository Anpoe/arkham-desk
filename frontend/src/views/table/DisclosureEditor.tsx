import { useState } from 'react'
import { LuEye, LuPlus, LuX } from 'react-icons/lu'
import type { System } from './store'

export default function DisclosureEditor({
  value,
  system,
  change,
}: {
  value: string
  system: System
  change: (v: string) => void
}) {
  const [raw, toggle] = useState(false)
  const lines = value ? value.split(/\r?\n/) : []
  const grades =
    system === 'coc' ? ['直接', '成功', '困难成功', '极难成功', '大成功'] : ['直接', '成功']
  function replace(i: number, line: string) {
    change(lines.map((v, j) => (i === j ? line : v)).join('\n'))
  }
  return (
    <div className="folio-wide">
      <div className="folio-bar">
        <LuEye />
        披露条件
        <button aria-pressed={raw} onClick={() => toggle(!raw)}>
          {raw ? '逐条编辑' : '原文编辑'}
        </button>
        {!raw && (
          <button onClick={() => change([...lines, '[直接]→'].join('\n'))}>
            <LuPlus />
            添加条件
          </button>
        )}
      </div>
      <div key={String(raw)} className="folio-stack fade-in">
        {raw ? (
          <textarea
            aria-label="披露条件"
            rows={5}
            value={value}
            title="[直接]进入房间→看到桌子"
            onChange={(e) => change(e.target.value)}
          />
        ) : (
          lines.map((line, i) => {
            const match = line.match(/^\[([^\]]+)\]([^→]*)→(.*)$/)
            const [, grade, when, result] = match ?? []
            return (
              <div className="folio-rule fade-in" key={i}>
                {match && grades.includes(grade) ? (
                  <>
                    <label className="folio-grade">
                      <span>检定等级</span>
                      <select
                        value={grade}
                        aria-label={'检定等级 ' + (i + 1)}
                        onChange={(e) =>
                          replace(i, '[' + e.target.value + ']' + when + '→' + result)
                        }
                      >
                        {grades.map((g) => (
                          <option key={g}>{g}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>触发条件</span>
                      <input
                        title={
                          system === 'dnd'
                            ? grade === '直接'
                              ? '例：进入房间 / 白天接触'
                              : '例：DC 15 感知（察觉）'
                            : grade === '直接'
                              ? '例：进入房间 / 检查桌面'
                              : '例：侦查检查地板'
                        }
                        value={when}
                        onChange={(e) =>
                          replace(
                            i,
                            '[' + grade + ']' + e.target.value.replaceAll('→', '⇒') + '→' + result
                          )
                        }
                      />
                    </label>
                    <label>
                      <span>可透露内容</span>
                      <textarea
                        rows={1}
                        title={
                          system === 'dnd'
                            ? grade === '直接'
                              ? '例：可直接念给玩家的描述'
                              : '例：发现书架后的暗门'
                            : grade === '直接'
                              ? '例：桌上放着一封旧信'
                              : '例：地板上有拖曳划痕'
                        }
                        value={result}
                        onChange={(e) =>
                          replace(
                            i,
                            '[' + grade + ']' + when + '→' + e.target.value.replaceAll('\n', ' ')
                          )
                        }
                      />
                    </label>
                  </>
                ) : (
                  <label className="folio-legacy">
                    原文
                    <input value={line} onChange={(e) => replace(i, e.target.value)} />
                  </label>
                )}
                <button
                  aria-label={'删除条件 ' + (i + 1)}
                  onClick={() => change(lines.filter((_, j) => j !== i).join('\n'))}
                >
                  <LuX />
                </button>
                {match && (!when.trim() || !result.trim()) && (
                  <span role="alert">请补齐触发条件和可透露内容。</span>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
