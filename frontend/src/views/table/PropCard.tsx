import { useRef, useState } from 'react'
import {
  LuRotateCw,
  LuSearch,
  LuZoomIn,
  LuWatch,
  LuSend,
  LuBookOpen,
  LuKeyRound,
  LuRadio,
} from 'react-icons/lu'
import { mediaUrl } from '../../api'
import CharacterDialog from '../../components/characters/CharacterDialog'
import { createPortal } from 'react-dom'
import type { Module, State } from './store'
import type { TableProp, PropAction, PropView } from './tableProps'
import { visibleArt } from './useHostMedia'
import PropFrame from './PropFrame'
import openArt from './watch-open-v1.png'
import backArt from './watch-back-v1.png'
import watchArt from './watch-v1.png'
import './propCard.css'

type Props = {
  generatedArt?: string
  item: TableProp
  module: Module
  state: State
  view: PropView
  blocked?: string
  onView: (v: PropView) => void
  onClose: () => void
  onAction: (kind: PropAction['kind'], value: string) => void
}

export function propImage(item: TableProp, module: Module, state: State) {
  const asset = item.art
  if (asset) {
    const matches = visibleArt(module, state).filter(
      (a) => a.kind === asset.kind && a.digest === asset.digest && a.id === asset.id
    )
    return matches.length === 1
      ? mediaUrl('/maps/' + encodeURIComponent(asset.id) + '/file')
      : undefined
  }
  if (item.name.includes('银') && item.name.includes('怀表'))
    return item.panel?.kind === 'watch_open' ? openArt : watchArt
}

export default function PropCard({
  item,
  generatedArt,
  module,
  state,
  view,
  blocked,
  onView,
  onAction,
  onClose,
}: Props) {
  const submitted = useRef(false)
  const [input, setInput] = useState('')
  const [choice, choose] = useState('')
  const [code, setCode] = useState('')
  const [failed, setFailed] = useState(false)
  const [plain, setPlain] = useState(false)
  const [selection, select] = useState('')
  const panel =
    item.panel?.schema === 1 && typeof item.panel.text === 'string' ? item.panel : undefined
  const fallback = !panel && typeof item.panel?.text === 'string' ? item.panel.text : undefined
  const kind = panel?.kind ?? (item.name.includes('怀表') ? 'watch' : 'item')
  const src = propImage(item, module, state) ?? generatedArt
  const pages = panel?.text.split(/\n\s*\n/).filter(Boolean) ?? []
  const page = Math.min(pages.length - 1, Math.max(0, view.page ?? 0))
  const reader = kind === 'document' || kind === 'terminal' || kind === 'board'
  const frequency = ((view.frequency ?? 880) / 10).toFixed(1)
  const current = panel?.scene === state.scene ? panel?.channels?.[frequency] : undefined
  const station = typeof current === 'string' ? current : undefined
  const text = reader ? pages[page] : (panel?.text ?? fallback)
  const showImage = src && !failed && (!view.back || src === watchArt) && !plain
  const watch = kind === 'watch' || kind === 'watch_open'
  const wide = panel?.mode === 'full'
  const update = (patch: PropView) => onView({ ...view, ...patch })
  return createPortal(
    <CharacterDialog
      title={item.name}
      description={item.description}
      maxWidth={wide ? 1080 : reader ? 640 : 500}
      onClose={onClose}
    >
      {(close) => {
        function act(op: PropAction['kind'], value: string) {
          if (blocked || !value.trim() || submitted.current) return
          submitted.current = true
          onAction(op, value.trim())
          close()
        }
        return (
          <div className="prop-card" data-mode={panel?.mode}>
            {item.panel && !panel && <div role="status">此版本只支持文字查看。</div>}
            {(src || watch || kind === 'html') && (
              <div className="prop-tools">
                <button aria-pressed={plain} onClick={() => setPlain(!plain)}>
                  纯文字
                </button>
                <button aria-pressed={!!view.zoom} onClick={() => update({ zoom: !view.zoom })}>
                  <LuZoomIn />
                  放大
                </button>
              </div>
            )}
            {showImage ? (
              <button
                className="prop-image"
                aria-label="切换图片大小"
                aria-pressed={!!view.zoom}
                onClick={() => update({ zoom: !view.zoom })}
              >
                <img
                  key={String(view.back)}
                  src={view.back ? backArt : src}
                  alt={item.name + (view.back ? ' · 背面' : '')}
                  onError={() => setFailed(true)}
                />
              </button>
            ) : watch && !plain ? (
              <div className="prop-face">
                <LuWatch aria-hidden />
                {view.back ? '背面' : '正面'}
              </div>
            ) : null}
            {failed && <div role="status">图片暂不可用，可继续文字调查。</div>}
            {kind === 'html' && panel && !plain && (
              <PropFrame
                panel={panel}
                value={
                  Number.isSafeInteger(view.value) && Math.abs(view.value!) <= 1000000
                    ? view.value!
                    : 0
                }
                onValue={(value) => update({ value })}
                onDraft={setInput}
                zoom={!!view.zoom}
              />
            )}
            {reader && pages.length > 1 && (
              <div className="prop-tools">
                {pages.map((part, i) => (
                  <button
                    key={i}
                    aria-pressed={page === i}
                    onClick={() => {
                      select('')
                      update({ page: i, read: [...new Set([...(view.read ?? []), page, i])] })
                    }}
                  >
                    {kind === 'terminal'
                      ? part.split('\n')[0].slice(0, 40)
                      : '第 ' + (i + 1) + ' 页'}
                    {kind === 'terminal' && i !== page && !view.read?.includes(i) ? ' · 未读' : ''}
                  </button>
                ))}
              </div>
            )}
            {!watch && view.back && <div role="status">背面 · 可请主持仔细检查</div>}
            {text && kind !== 'shop' && (
              <div
                key={page}
                className="prop-text"
                data-zoom={!!view.zoom}
                onMouseUp={() => select(window.getSelection()?.toString().trim() ?? '')}
                onTouchEnd={() => select(window.getSelection()?.toString().trim() ?? '')}
              >
                {text}
              </div>
            )}
            {reader && text && (
              <button
                disabled={!!blocked}
                onClick={() =>
                  act(
                    'extract',
                    (selection && text.includes(selection) ? selection : text)
                      .slice(0, 500)
                      .split('\n')[0]
                  )
                }
              >
                <LuBookOpen />
                {selection ? '摘录选中文字' : '摘录首行'}
              </button>
            )}
            {kind === 'shop' &&
              text?.split('\n').map((line, i) => {
                const [name, price, stock, currency] = line.split('|')
                const enough =
                  state.actors[0].items.filter((x) => x === currency).length >= Number(price)
                const reason =
                  panel?.scene !== state.scene
                    ? '已离场'
                    : !Number(stock)
                      ? '售罄'
                      : !enough
                        ? '余额不足'
                        : ''
                return (
                  <button
                    key={i}
                    aria-pressed={choice === line}
                    disabled={!!blocked || !!reason}
                    onClick={() => (choice === line ? act('buy', line) : choose(line))}
                  >
                    {choice === line
                      ? '确认购买 ' + name + ' · 扣除 ' + price + ' ' + currency
                      : name + ' · ' + price + ' ' + currency + ' · ' + (reason || '余 ' + stock)}
                  </button>
                )
              })}
            {kind === 'lock' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  act('unlock', code)
                }}
              >
                <input
                  aria-label="密码"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={12}
                  placeholder="输入数字"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
                <button disabled={!!blocked || !code}>
                  <LuKeyRound />
                  尝试开锁
                </button>
              </form>
            )}
            {kind === 'radio' && (
              <>
                <output>
                  {frequency} MHz · {station ?? '无信号'}
                </output>
                <input
                  type="range"
                  aria-label="调频"
                  min={880}
                  max={1079}
                  value={view.frequency ?? 880}
                  onChange={(e) => update({ frequency: Number(e.target.value) })}
                />
                <button
                  disabled={!!blocked || !station || !state.actors[0].items.includes('电池')}
                  title="需持有一节电池"
                  onClick={() => act('listen', frequency)}
                >
                  <LuRadio />
                  收听 · 消耗一节电池
                </button>
              </>
            )}
            <div className="prop-tools prop-actions">
              {(kind === 'watch' || kind==='item') && (
                <button aria-pressed={!!view.back} onClick={() => update({ back: !view.back })}>
                  <LuRotateCw />
                  {view.back ? '转回正面' : '翻面'}
                </button>
              )}
              {watch && (
                <>
                  {kind === 'watch' && (
                    <button disabled={!!blocked} onClick={() => act('open', '打开表盖')}>
                      打开表盖
                    </button>
                  )}
                  <button disabled={!!blocked} onClick={() => act('wind', '上弦')}>
                    上弦
                  </button>
                </>
              )}
              <button
                disabled={!!blocked}
                onClick={() => act('inspect', view.back ? '仔细观察背面' : '仔细观察')}
              >
                <LuSearch />
                仔细观察
              </button>
            </div>
            {blocked ? (
              <div role="status">{blocked}</div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  act('describe', input)
                }}
              >
                <input
                  aria-label="描述道具行动"
                  maxLength={500}
                  value={input}
                  placeholder="描述其他行动…"
                  onChange={(e) => setInput(e.target.value)}
                />
                <button disabled={!input.trim()}>
                  <LuSend />
                  行动
                </button>
              </form>
            )}
          </div>
        )
      }}
    </CharacterDialog>,
    document.body
  )
}
