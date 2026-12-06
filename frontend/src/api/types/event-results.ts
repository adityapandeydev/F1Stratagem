/* Generated from contracts/api/v1/event-results.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventResults {
  event: Event
  results: ResultRow[]
  session: string
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface ResultRow {
  constructor: Ref
  driver: Driver
  fastest_lap: FastestLap | null
  grid: number | null
  laps: number | null
  points: number | null
  position: number | null
  position_text: string
  status: string | null
  time: string | null
  time_ms: number | null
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
export interface FastestLap {
  lap: number | null
  rank: number | null
  time: string | null
}
