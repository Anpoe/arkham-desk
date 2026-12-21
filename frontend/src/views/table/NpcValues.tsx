import type { Entry, Module } from './store'
import { withFallbackMeta } from './NpcData'
import StatGroup from './StatGroup'
import EntryBody from './EntryBody'
type Props = { e: Entry; m: Module }
const coc = ['技能', '战斗与攻击', '护甲与弱点', '特殊能力', '法术', '理智损失', '其他数值'].map(
  (label) => ({ label, rows: 2 })
)
const attributes = [
  'STR',
  'CON',
  'SIZ',
  'DEX',
  'APP',
  'INT',
  'POW',
  'EDU',
  '幸运',
  'HP',
  'MP',
  'SAN',
  'MOV',
  'DB',
  '体格',
  '每轮攻击次数',
  '护甲',
]
export function splitCoc(text: string) {
  const data = new Map<string, string>()
  const lines = text.split('\n')
  let section = false
  const other = lines.filter((line) => {
    if (line.startsWith('【')) section = true
    if (section) return true
    const match = line.match(/^([^：:\s]+)\s*[：:]\s*(.*)$/)
    if (!match || !attributes.includes(match[1]) || data.has(match[1])) return true
    data.set(match[1], match[2])
    return false
  })
  return { data, other: other.join('\n').trim() }
}
export function Values({ e, m, update }: Props & { update: (p: Partial<Entry>) => void }) {
  const { data, other } =
    m.system === 'coc'
      ? splitCoc(e.numbers ?? '')
      : { data: new Map<string, string>(), other: withFallbackMeta(e.numbers ?? '', e.text ?? '') }
  function save(body: string) {
    update({
      statSource: undefined,
      numbers: [...Array.from(data, ([k, v]) => (v ? k + '：' + v : '')), body]
        .filter(Boolean)
        .join('\n'),
    })
  }
  return (
    <div className="fade-in">
      {m.system === 'coc' && (
        <>
          <div className="vital-strip">
            {['HP', 'MP', 'SAN'].map((k) => (
              <label key={k}>
                <span>
                  {k} · {{ HP: '生命', MP: '魔法', SAN: '理智' }[k]}
                </span>
                <input
                  aria-label={k}
                  placeholder="—"
                  value={data.get(k) ?? ''}
                  onChange={(ev) => {
                    data.set(k, ev.target.value)
                    save(other)
                  }}
                />
              </label>
            ))}
          </div>
          <div className="score-strip coc-scores">
            {attributes.slice(0, 9).map((k, i) => (
              <label key={k}>
                <span>
                  {['力量', '体质', '体型', '敏捷', '外貌', '智力', '意志', '教育', '幸运'][i]}{' '}
                  <small>{i === 8 ? 'LUK' : k}</small>
                </span>
                <input
                  aria-label={k}
                  placeholder="—"
                  value={data.get(k) ?? ''}
                  onChange={(ev) => {
                    data.set(k, ev.target.value)
                    save(other)
                  }}
                />
              </label>
            ))}
          </div>
          <StatGroup
            title="移动与战斗"
            count={attributes.slice(12).filter((k) => data.get(k)).length}
          >
            {attributes.slice(12).map((k) => (
              <label className="folio-section-field" key={k}>
                <span>{k === 'MOV' ? '移动 MOV' : k === 'DB' ? '伤害加值 DB' : k}</span>
                <input
                  aria-label={k}
                  value={data.get(k) ?? ''}
                  onChange={(ev) => {
                    data.set(k, ev.target.value)
                    save(other)
                  }}
                />
              </label>
            ))}
          </StatGroup>
        </>
      )}
      <EntryBody
        heading="能力与战斗"
        system={m.system}
        kind="怪物"
        text={other}
        change={save}
        template=""
        sections={m.system === 'coc' ? coc : []}
        entries={m.entries}
        currentId={e.id}
      />
    </div>
  )
}
