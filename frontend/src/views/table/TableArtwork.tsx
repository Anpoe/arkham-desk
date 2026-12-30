import { LuMoonStar, LuCloudRain, LuScrollText, LuKeyRound, LuDices } from 'react-icons/lu'
import catalog from './rollCatalog.json'
export const { categories, examples } = catalog

export function TableGlyph({ name }: { name: string }) {
  const Icon = /夜|森林|遭遇/.test(name)
    ? LuMoonStar
    : /天|雨/.test(name)
      ? LuCloudRain
      : /传闻|线索/.test(name)
        ? LuScrollText
        : /物|宝/.test(name)
          ? LuKeyRound
          : LuDices
  return <Icon aria-hidden size={19} strokeWidth={1.55} />
}
