import { LuDices } from 'react-icons/lu'

export function readRoll(text: string) {
  const check = text.match(
    /^(.+?)\s*(?:·\s*)?(D100|D20)\s+(?:(奖励\d+|惩罚\d+|优势|劣势)\s*(?:·\s*)?([\d /]+)\s*→\s*)?(-?\d+(?:(?:\s*[+−-]\s*\d+)?\s*=\s*-?\d+)?)\s*\/\s*(目标|AC|DC)?\s*(-?\d+(?:\.\d+)?)\s*·\s*(.+)$/
  )
  if (check) {
    const [, title, die, edge, dice, score, goal, limit, outcome] = check
    const [base, total] = score.split(/\s*=\s*/)
    return {
      title: title.trim(),
      die,
      edge,
      dice,
      score: total ?? base,
      math: total ? base : '',
      goal: goal || '目标',
      limit,
      outcome,
    }
  }
  const free = text.match(/^(.*?[dD]\d+.*?)\s*·\s*([\d\s+−-]+)\s*=\s*(-?\d+)$/)
  if (free)
    return {
      title: free[1].trim(),
      score: free[3],
      math: free[2].trim(),
      die: '',
      goal: '',
      limit: '',
      edge: '',
      dice: '',
      outcome: '',
    }
}
export default function CheckResult({ roll }: { roll: NonNullable<ReturnType<typeof readRoll>> }) {
  const failed = /失败|未通过|未命中/.test(roll.outcome)
  return (
    <div className="check-result">
      <div>
        <LuDices />
        {roll.title}
        <span>{roll.die}</span>
      </div>
      <div>
        <strong>{roll.score}</strong>
        {roll.goal && (
          <span>
            /　{roll.goal} {roll.limit}
          </span>
        )}
        {roll.outcome && <b className={failed ? 'loss' : 'gain'}>{roll.outcome}</b>}
      </div>
      {roll.edge && (
        <div>
          {roll.edge}
          {roll.dice
            .trim()
            .split(' / ')
            .map((v, i) => (
              <span
                key={i}
                className={
                  v === (roll.math || roll.score).split(' ')[0]
                    ? 'record-kind chosen'
                    : 'record-kind'
                }
              >
                {v}
              </span>
            ))}
        </div>
      )}
      {roll.math && <div>{roll.math}</div>}
    </div>
  )
}
