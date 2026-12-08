/* Generated from contracts/api/v1/event-lap-traces.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventLapTraces {
  event: Event
  session: string
  traces: LapTrace[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface LapTrace {
  driver: LapDriver
  lap_time_s: number
  speed: number[]
  step_m: number
  throttle: number[]
  time_s: number[]
  top_gear: number | null
  top_rpm: number | null
  top_speed: number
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
