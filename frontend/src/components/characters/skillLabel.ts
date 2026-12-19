// Keep the original values for formulas, ownership checks and saved characters.
const skills = new Map([
  ['Acrobatics', '特技'],
  ['Animal Handling', '驯兽'],
  ['Arcana', '奥秘'],
  ['Athletics', '运动'],
  ['Deception', '欺瞒'],
  ['History', '历史'],
  ['Insight', '洞悉'],
  ['Intimidation', '威吓'],
  ['Investigation', '调查'],
  ['Medicine', '医学'],
  ['Nature', '自然'],
  ['Perception', '察觉'],
  ['Performance', '表演'],
  ['Persuasion', '说服'],
  ['Religion', '宗教'],
  ['Sleight of Hand', '巧手'],
  ['Stealth', '隐匿'],
  ['Survival', '生存'],
])

export function skillLabel(value: string, target?: string, language?: string) {
  if (!language?.startsWith('zh') || !target?.includes('skill')) return value
  return skills.get(value) ?? value
}
