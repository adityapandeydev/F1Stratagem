/* Generated from contracts/api/v1/records.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Records {
  as_of: Event
  firsts: RecordFirst[]
  kind: string
  news: RecordNews[]
  quickest: RecordQuickest[]
  records: Record[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface RecordFirst {
  ages: number[]
  id: string
  oldest: RecordPlace
  title: string
  youngest: RecordPlace
}
export interface RecordPlace {
  event: Event
  from: Event | null
  person: RecordPerson
  place: number
  value: RecordValue
  with: RecordWith | null
}
export interface RecordPerson {
  id: string
  name: string
  racing: boolean
  season: number
  team: Ref | null
}
export interface Ref {
  id: string
  name: string
}
export interface RecordValue {
  days: number | null
  value: number
  years: number | null
}
export interface RecordWith {
  id: string
  kind: string
  name: string
  races: number | null
}
export interface RecordNews {
  before: RecordSecond | null
  event: Event | null
  holder: RecordPerson | null
  missing: number | null
  person: RecordPerson
  record: string
  title: string
  unit: string
  value: RecordValue
  what: string
  with: RecordWith | null
}
export interface RecordSecond {
  person: RecordPerson
  value: RecordValue
}
export interface RecordQuickest {
  best: number[]
  careers: RecordCareer[]
  counted: string
  marks: number[]
}
export interface RecordCareer {
  all: number
  person: RecordPerson
  starts: number[]
}
export interface Record {
  equal: RecordPerson[]
  group: string
  holder: RecordPlace
  id: string
  lowest: boolean
  reigns: RecordReign[]
  second: RecordSecond | null
  since: Event
  title: string
  unit: string
}
export interface RecordReign {
  at: number
  from: Event
  person: RecordPerson
  steps: number[][]
  to: Event | null
  value: RecordValue
}
