export type Reversal = {
  name: string
  person: string
  remove_link: boolean
  remove_person: boolean
  retained: boolean
}
export type Reference = {
  source_status?: 'current'|'changed'|'unavailable'
  target_name?: string
  name: string
  resource_kind: string
  target: string
  purpose: string
  quote: string
  page: number
}

export type EventEntry = {
  id: string
  index: number
  session_number: number
  time?: string
  place_name: string
  scene_name: string
  names: string[]
  known_names: string[]
  kind: string
  text: string
  quote: string
  source: string
  uncertainty: string
  reason?: string
  previous?: string
  item?: string
  quantity: number
  from_name?: string
  to_name?: string
  scene?: string
  settled_record?: string
  superseded_by?: string
  reversed?: boolean
  affected: string[]
}

type Entry = {
  name: string
  module: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
}
export type Changes = {
  events?: EventEntry[]
  skipped?: number[]
  holders?: { id: string; name: string; quantity: number }[]
  latest?: string
  settled_record?: string
  schema?: string
  tags_before?: string[]
  tags_after?: string[]
  previous_page?: number
  after?: string
  version?: string
  fields?: { field: string; before: unknown; after: unknown }[]
  excerpt?: { index: number; text: string; adopted: boolean }[]
  session?: number
  name?: string
  person?: string
  before?: string | Reference
  stubs?: string[]
  undo?: Reversal[]
  citation?: Reference
  entries?: Entry[]
  affected_campaigns?: number
  recover?: boolean
  page?: number
}
