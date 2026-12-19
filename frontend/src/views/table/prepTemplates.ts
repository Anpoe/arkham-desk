import cocTools from './prepTools.json'
import dndTools from './prepToolsDnd.json'
import type { PrepFocus, System } from './store'

export type PrepToolDef = {
  focus: string
  purpose: string
  fields: string[]
  gated: boolean
}

export function getPrepTools(system: System = 'coc'): Record<string, PrepToolDef> {
  return system === 'dnd' ? dndTools : cocTools
}

export function getPrepKinds(system: System = 'coc'): string[] {
  return [...Object.keys(getPrepTools(system)), '便签']
}

export function hasPrepKind(kind: string): boolean {
  return Object.hasOwn(cocTools, kind) || Object.hasOwn(dndTools, kind)
}

export function getFocusLabels(system: System = 'coc'): Record<PrepFocus, string> {
  if (system === 'dnd') {
    return {
      all: '综合提取',
      world: '世界与剧情',
      mechanics: '战斗、资源与机制',
      play: '跑团速查与探索',
    }
  }
  return {
    all: '综合提取',
    world: '背景、人物与事件',
    mechanics: '物品、规则与结局',
    play: '场景与线索',
  }
}
