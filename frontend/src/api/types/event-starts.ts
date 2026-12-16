/* Generated from contracts/api/v1/event-starts.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventStarts {
  cars: StartCar[]
  event: Event
  measured: boolean
  reason: string
  session: string
}
export interface StartCar {
  driver: LapDriver
  grid: number | null
  lap1: number | null
  launch_s: number | null
  pit_lane: boolean
  reason: string
}
export interface LapDriver {
  code: string
  id: string
  number: string
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
