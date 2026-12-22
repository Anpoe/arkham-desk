// Older imports kept only the name of each spellcasting formula.
function restoreSpellFormulas(body: string) {
  return body.replace(
    /豁免DC[^\r\n]*攻击[^\r\n]*?(魅力|智力|感知|施法属性)调整值。?\r?\n法术\r?\n法术(?=\r?$)/gm,
    (match, ability) => {
      const terms = '你的熟练加值＋你的' + ability + '调整值'
      return match.replace(
        /法术\r?\n法术$/,
        () => '法术豁免DC＝8＋' + terms + '\n法术攻击调整值＝' + terms
      )
    }
  )
}

const markers: Record<string, string> = {
  h: '命中：',
  hom: '命中或未命中：',
  recharge: '充能（6）',
  actSaveFail: '豁免失败：',
  actSaveSuccess: '豁免成功：',
  actSaveSuccessOrFail: '无论豁免成功与否：',
  hitYourSpellAttack: '你的法术攻击调整值',
  dcYourSpellSave: '你的法术豁免DC',
}

export function isRuleFormula(line: string) {
  return /^(法术|气|战技|奥术射击|灵能)(豁免DC＝8＋|攻击调整值＝)你的熟练加值＋/.test(line)
}

// Restrict legacy replacements to the surrounding sentences from the old packs.
export function restoreRuleText(text: string, name = '') {
  if ((name === '屠杀箭' || name === '屠杀弩矢') && text.includes('{=baseName/l}')) {
    const base = name.slice(2)
    text = text
      .replaceAll('{=baseName/at} {=baseName/l} 的杀戮', name)
      .replaceAll('{@i {=baseName/l}的龙类屠杀箭}', '屠龙' + base)
      .replaceAll('{@i {=baseName/l}的蓝龙屠戮}', '屠蓝龙' + base)
      .replaceAll('{=baseName/a} {=baseName/l} 的杀戮', name)
      .replaceAll('{=baseName/a} {=baseName/l}屠戮武器', name)
      .replaceAll('一把非魔法的{=baseName/l}', '一支非魔法的' + base)
      .replaceAll('{=baseName/l}', base)
  }
  return restoreSpellFormulas(text)
    .replace(/(其豁免DC如下：\r?\n)Ki$/gm, '$1气豁免DC＝8＋你的熟练加值＋你的感知调整值')
    .replace(
      /(战技的豁免DC为：\r?\n)战技$/gm,
      '$1战技豁免DC＝8＋你的熟练加值＋你的力量或敏捷调整值（由你选择）'
    )
    .replace(
      /(奥术射击豁免DC的计算方式如下：\r?\n)奥术射击$/gm,
      '$1奥术射击豁免DC＝8＋你的熟练加值＋你的智力调整值'
    )
    .replace(
      /(灵能才赋设定豁免检定DC或用其发动攻击掷骰时，使用你的智力调整值。\r?\n)纪律\r?\n纪律$/gm,
      '$1灵能豁免DC＝8＋你的熟练加值＋你的智力调整值\n灵能攻击调整值＝你的熟练加值＋你的智力调整值'
    )
    .replace(/(参考|详见) *10的(施法[^。\n]*?) *11的 */g, '$1第十章的$2第十一章的')
    .replaceAll('灵光无法穿透被3或覆盖的地方', '灵光无法穿透全身掩护')
    .replace(/\{@(\w+)\}/g, (token, key) => (Object.hasOwn(markers, key) ? markers[key] : token))
}
