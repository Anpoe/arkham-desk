import { expect, it } from 'vitest'
import { restoreRuleText } from './ruleText'
it.each([
  ['战技的豁免DC为：\n战技', '力量或敏捷调整值（由你选择）'],
  ['奥术射击豁免DC的计算方式如下：\n奥术射击', '智力调整值'],
  [
    '灵能才赋设定豁免检定DC或用其发动攻击掷骰时，使用你的智力调整值。\n纪律\n纪律',
    '灵能攻击调整值＝你的熟练加值＋你的智力调整值',
  ],
  [
    '参考 10的施法规则，以及 11的 圣武士法术列表',
    '参考第十章的施法规则，以及第十一章的圣武士法术列表',
  ],
  ['灵光无法穿透被3或覆盖的地方', '灵光无法穿透全身掩护'],
  ['{@h}12 {@actSaveSuccess}减半', '命中：12 豁免成功：减半'],
  ['战技\n纪律\n{@unknown}', '战技\n纪律\n{@unknown}'],
])('restores %s once', (body, expected) => {
  const restored = restoreRuleText(body)
  expect(restored).toContain(expected)
  expect(restoreRuleText(restored)).toBe(restored)
})
it('resolves ammunition names only in the corresponding item template', () => {
  const text = '{@i {=baseName/l}的龙类屠杀箭}'
  expect(restoreRuleText(text, '屠杀弩矢')).toBe('屠龙弩矢')
  expect(restoreRuleText(text, '其他')).toBe(text)
})
