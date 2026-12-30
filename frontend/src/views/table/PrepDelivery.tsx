import { useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../../api/client'
import { goldBtn, ghostBtn } from '../../components/characters/characterStyles'
import { LuBookOpen, LuListChecks, LuDices, LuScanText } from 'react-icons/lu'
import useExitPresence from '../../hooks/useExitPresence'
import { useTable } from './store'

const base = '/table/prep-tasks'
const titles: Record<string, string> = {
  overview: '故事总览',
  timeline: '时间线',
  motives: '人物动机',
  clues: '线索与伏笔',
  choices: '玩家行动',
  risks: '风险',
  tools: '工具需求',
  opening: '开场推演',
  failure: '失败路线',
  alternate: '其他路线',
  untested: '未实测',
  blockers: '阻塞',
}
type Report = {
  coverage?: {
    index: number
    page?: number
    reading: string
    review: string
    cards: number
    exclusion: string
  }[]
  audit: {
    toolResults: Record<string, number | boolean>
    simulation: { checks: number; untested: number; risks: string[]; blockers: string[] }
  }
  plan: Record<string, string | string[] | Record<string, string>>
  rehearsal: Record<string, string | string[]>
  issues: string[]
}
export function Delivery({
  id,
  count,
  disabled,
  onExpand,
}: {
  onExpand: (open: boolean) => void
  id: string
  count: number
  disabled: boolean
}) {
  const { savedRevision, refreshSaved } = useTable()
  const [report, show] = useState<Report>()
  const [expanded, expand] = useState(false)
  const mounted = useExitPresence(expanded)
  const [section, select] = useState('story')
  const [mid, open] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function run(action: 'publish' | 'report') {
    wait(true)
    fail('')
    try {
      const revision = await savedRevision?.(true)
      const data = await api.post(base + '/' + id + '/delivery/' + action, { revision })
      if (action === 'report') {
        show(data as Report)
        expand(true)
        onExpand(true)
      } else {
        const result = data as { module: string; revision: number }
        await refreshSaved?.(result.revision)
        open(result.module)
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '请刷新后重试')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="pt-row">
        <button
          type="button"
          style={ghostBtn}
          disabled={busy || disabled}
          aria-expanded={expanded}
          onClick={() => (expanded ? (expand(false), onExpand(false)) : void run('report'))}
        >
          {expanded ? '收起主持报告' : '查看主持报告（含剧透）'} · {count} 条
        </button>
        {mid ? (
          <Link to={'/prep?module=' + encodeURIComponent(mid)}>打开备团副本</Link>
        ) : (
          expanded &&
          report &&
          !report.issues.length && (
            <button
              type="button"
              style={goldBtn}
              disabled={busy || disabled}
              onClick={() => void run('publish')}
            >
              另存备团副本
            </button>
          )
        )}
      </div>
      {error && <div role="alert">{error}</div>}
      {mounted && report && (
        <div className="pt-stack prep-delivery" data-open={expanded} inert={!expanded}>
          <div className="prep-switch" role="group" aria-label="主持报告分类">
            {(
              [
                ['story', '故事', LuBookOpen],
                ['tools', '工具', LuListChecks],
                ['trial', '试跑', LuDices],
                ['coverage', '复核', LuScanText],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                type="button"
                key={key}
                aria-pressed={section === key}
                onClick={() => select(key)}
              >
                <Icon size={15} />
                {label}
              </button>
            ))}
          </div>
          {section === 'trial' && (
            <div className="prep-metrics">
              模拟角色 · 已检查 {report.audit.simulation.checks} 项 · 未覆盖{' '}
              {report.audit.simulation.untested} 项
              {[...report.audit.simulation.blockers, ...report.audit.simulation.risks].map((t) => (
                <div key={t}>{t}</div>
              ))}
            </div>
          )}
          {section === 'tools' && (
            <dl className="prep-tool-list">
              {Object.entries(report.audit.toolResults).map(([key, v]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{typeof v === 'boolean' ? (v ? '已就绪' : '未生成') : v + ' 项'}</dd>
                </div>
              ))}
            </dl>
          )}
          {!!report.issues.length && <div role="alert">{report.issues.join('、')}</div>}
          <div key={section} className="prep-report-body fade-in">
            {section === 'coverage' &&
              report.coverage?.map((row) => (
                <div key={row.index}>
                  <strong>
                    第 {row.index + 1} 段{row.page ? ' · 第 ' + row.page + ' 页' : ''} · {row.cards}{' '}
                    条
                  </strong>
                  <div>{row.reading}</div>
                  <div className="prep-check-note">{row.exclusion || row.review}</div>
                </div>
              ))}
            {section !== 'coverage' &&
              Object.entries(section === 'trial' ? report.rehearsal : report.plan).map(([k, v]) => {
                if ((section === 'tools') !== (k === 'tools')) return null
                const lines =
                  typeof v === 'string'
                    ? [v]
                    : Array.isArray(v)
                      ? v
                      : Object.entries(v).map(([a, b]) => a + ' · ' + b)
                return lines.length ? (
                  <div key={k}>
                    <strong>{titles[k] || k}</strong>
                    {lines.map((s, i) => (
                      <div key={i}>{s}</div>
                    ))}
                  </div>
                ) : null
              })}
          </div>
        </div>
      )}
    </>
  )
}
