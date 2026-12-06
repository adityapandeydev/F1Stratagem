/* Generated from contracts/api/v1/event-qualifying.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventQualifying {
  event: Event
  results: QualifyingRow[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface QualifyingRow {
  constructor: Ref
  driver: Driver
  position: number | null
  q1: string | null
  q2: string | null
  q3: string | null
}
export interface Ref {
  id: string
  name: string
}
export interface Driver {
  code: string | null
  family_name: string
  given_name: string
  id: string
  nationality: string | null
  number: string | null
}
