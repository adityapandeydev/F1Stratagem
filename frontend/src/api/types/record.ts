/* Generated from contracts/api/v1/record.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Record {
  careers: RecordCareers | null
  kind: string
  places: RecordPlace[]
  record: Record1
}
export interface RecordCareers {
  named: RecordLine[]
  others: RecordLine[]
}
export interface RecordLine {
  person: RecordPerson
  points: number[][]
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
export interface RecordPlace {
  event: Event
  from: Event | null
  person: RecordPerson
  place: number
  value: RecordValue
  with: RecordWith | null
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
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
export interface Record1 {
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
export interface RecordSecond {
  person: RecordPerson
  value: RecordValue
}
