export const kinds = ['人物', '地点', '物品', '组织', '事件']
export const views = ['事实', '传闻', '已知', '判断', '秘密', '谎言', '经历', '关系', '披露条件']
export const empty = {
  kind: '人物',
  subject: '',
  view: '事实',
  slot: '',
  value: '',
  basis: '',
  sender: '',
  public: false,
  correction: '',
}
export type Memory = typeof empty & { active?: boolean; at?: number; source?: number }
export type Snapshot = CalendarData & {
  branch: string
  manual: boolean
  rows: Memory[]
  people?: { name: string; text?: string; goal?: string; disclosure?: string }[]
  minute: number
  origin: string
  revision: number
  generation: string
}
export type Write = (action: string, args: object) => Promise<boolean>
export const baseRule = { kind: '人物', subject: '', view: '事实', slot: '', op: '等于', value: '' }
export type Rule = typeof baseRule
export type Plan = {
  ref: string
  title: string
  at: number | null
  delay: number
  repeat: string
  needs: Rule[]
  cancel: Rule[]
  effects: Rule[]
  anyOf: boolean
  place: string
  npc: string
  interrupt: boolean
  public: boolean
  status: string
  result?: string
}
export type CalendarData = {
  time: string
  plans: Plan[]
  timeline: Plan[]
  stopped: string
  appointments?: { ref: string; note: string; status: string; at: number }[]
}
export const blank: Plan = {
  ref: '',
  title: '',
  at: null,
  delay: 0,
  repeat: '一次',
  needs: [],
  cancel: [],
  effects: [],
  anyOf: false,
  place: '',
  npc: '',
  interrupt: false,
  public: false,
  status: '',
}
export const days = '日一二三四五六'
export const statuses: Record<string, string> = {
  waiting: '等待条件',
  scheduled: '待发生',
  resolved: '已完成',
  blocked: '待核对',
  skipped: '已跳过',
  cancelled: '已取消',
}
export function epoch(s: string) {
  return Date.parse(s.replace(' ', 'T') + 'Z')
}
export function stamp(ms: number) {
  return new Date(ms).toISOString().slice(0, 16)
}
export function when(data: Snapshot, at: number | null) {
  if (at === null) return '条件触发'
  const ms = epoch(data.origin) + at * 60000
  if (!isFinite(ms)) return '+' + at + ' 分钟'
  const d = new Date(ms)
  return stamp(ms).slice(0, 10) + ' 周' + days[d.getUTCDay()] + ' ' + stamp(ms).slice(11)
}
