/* Generated from contracts/api/v1/event-quali-runs.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventQualiRuns {
  drivers: QualiRunDriver[]
  event: Event
  left_out: string[]
  session: string
  traces: QualiRunTrace[]
}
export interface QualiRunDriver {
  driver: LapDriver
  runs: QualiRun[]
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
export interface QualiRun {
  compound: string
  free: boolean
  lap_time_s: number
  run: number
  s1_s: number | null
  s2_s: number | null
  s3_s: number | null
  segment: string | null
  started_s: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface QualiRunTrace {
  run: number
  segment: string | null
  speed: number[]
  step_m: number
  throttle: number[]
  time_s: number[]
}
