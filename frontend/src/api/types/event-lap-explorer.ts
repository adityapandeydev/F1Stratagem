/* Generated from contracts/api/v1/event-lap-explorer.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventLapExplorer {
  event: Event
  laps: ExplorerLap[]
  left_out: string[]
  length_m: number
  sector1_m: number | null
  sector2_m: number | null
  session: string
  traces: ExplorerTrace[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface ExplorerLap {
  compound: string | null
  driver: LapDriver
  id: string
  kind: string
  lap_time_s: number
  name: string
  position: number | null
  run: number | null
  segment: string | null
  traffic: boolean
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
export interface ExplorerTrace {
  brake: (number | null)[]
  gear: (number | null)[]
  height_m: (number | null)[]
  id: string
  speed: number[]
  step_m: number
  throttle: number[]
  time_s: number[]
}
