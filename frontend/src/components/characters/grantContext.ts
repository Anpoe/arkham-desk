import { createContext } from 'react'
import type { ContentRefValue } from './ContentBrowser'
type Values = Record<string, unknown>
export const GrantContext = createContext<{
  schema: string
  data: Values
  entries: Values
  patch: (changes: Values) => void
} | null>(null)
export const gearGrants: Record<string, { title: string; items: ContentRefValue[] }> = {
  '5et-cn-62211df8fd340b994aba3c1b': {
    title: '仪式施法者',
    items: [{ _inline: true, name: '仪式书' }],
  },
  '5et-cn-9791ba72e0cd84cfdd0d62ef': {
    title: '书之魔契',
    items: [{ _inline: true, name: '影之书' }],
  },
  '5et-cn-29666cceaf258f6d1f9136a2': {
    title: '通灵师',
    items: [{ _ref: '5et-cn-3df25b5731766235648e9cfe', name: '纸牌' }],
  },
  '5et-cn-1774219436361d3115dd1d47': {
    title: '刺客工具',
    items: [
      { _ref: '5et-cn-9a7cb20a64b73cd5799322f3', name: '易容工具' },
      { _ref: '5et-cn-fd1611fddcc2f32de2084f06', name: '毒药工具' },
    ],
  },
}
