/* Generated from contracts/api/v1/record-reach.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface RecordReach {
  as_of: Event
  chances: RecordChance[]
  now: RecordNow[]
  round: number
  season: number
  waiting: boolean
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface RecordChance {
  counted: string
  first: number
  held: number
  holder: string
  missing: number
  pace: number | null
  racer: RecordRacer
  record: string
  rival: boolean
  streak: boolean
  title: string
  value: number
}
export interface RecordRacer {
  id: string
  name: string
  season: number
  team: string
}
export interface RecordNow {
  counted: string
  here: boolean
  new: boolean
  racers: RecordRacer[]
  record: string
  title: string
  value: number
}
