export type Die = { sides: number; value: number; tens?: boolean; unit?: boolean }
export type Check = '自由投掷' | '技能检定' | '属性检定' | '豁免' | '攻击'
export function throwDice(
  pool: number[],
  mode: Check,
  target: number,
  mod: number,
  edge: number,
  difficulty: number,
  random = (n: number) => Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * n)
) {
  const dice: Die[] = []
  function percentile(extra: number) {
    const unit = random(10)
    const results = Array.from({ length: 1 + Math.abs(extra) }, () => {
      const value = random(10) * 10
      dice.push({ sides: 10, value, tens: true })
      return value + unit || 100
    })
    dice.push({ sides: 10, value: unit, unit: true })
    return results
  }
  const draw = (sides: number) => {
    if (sides === 100) return percentile(0)[0]
    const value = random(sides) + 1
    dice.push({ sides, value })
    return value
  }
  const bonus = mod > 0 ? ' + ' + mod : mod < 0 ? ' − ' + -mod : ''
  if (mode === '自由投掷') {
    const values = [...new Set(pool)].flatMap((n) => pool.filter((v) => v === n).map(draw))
    const label = [...new Set(pool)]
      .map((n) => pool.filter((x) => x === n).length + 'd' + n)
      .join(' + ')
    return {
      dice,
      text:
        label +
        bonus +
        ' · ' +
        values.join(' + ') +
        bonus +
        ' = ' +
        values.reduce((a, b) => a + b, mod),
    }
  }
  if (mode === '技能检定') {
    const values = percentile(edge)
    const value = edge < 0 ? Math.max(...values) : Math.min(...values)
    const limit = Math.floor(target / difficulty)
    const level =
      value === 100 || (target < 50 && value >= 96)
        ? '大失败'
        : value === 1
          ? '大成功'
          : value > target
            ? '失败'
            : value <= Math.floor(target / 5)
              ? '极难成功'
              : value <= Math.floor(target / 2)
                ? '困难成功'
                : '普通成功'
    const outcome = level.includes('成功') && value > limit && value !== 1 ? '（未通过）' : ''
    const kind = difficulty === 5 ? '极难' : difficulty === 2 ? '困难' : '普通'
    const extra = edge
      ? (edge > 0 ? '奖励' : '惩罚') + Math.abs(edge) + ' · ' + values.join(' / ') + ' → '
      : ''
    return {
      dice,
      text: `${kind}检定（技能 ${target}） · D100 ${extra}${value} / 目标 ${limit} · ${level}${outcome}`,
    }
  }
  const values = edge ? [draw(20), draw(20)] : [draw(20)]
  const natural = edge < 0 ? Math.min(...values) : Math.max(...values)
  const attack = mode === '攻击'
  const outcome =
    attack && natural === 20
      ? '重击'
      : attack && natural === 1
        ? '自动未命中'
        : natural + mod >= target
          ? attack
            ? '命中'
            : '成功'
          : attack
            ? '未命中'
            : '失败'
  const extra = edge ? (edge > 0 ? '优势' : '劣势') + ' ' + values.join(' / ') + ' → ' : ''
  return {
    dice,
    text: `${mode} · D20 ${extra}${natural}${bonus} = ${natural + mod} / ${attack ? 'AC' : 'DC'} ${target} · ${outcome}`,
  }
}
