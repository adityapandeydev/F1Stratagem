/* Generated from contracts/api/v1/event-lap-explorer.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventLapExplorer {
  drivers: ExplorerDriver[]
  event: Event
  laps: ExplorerLap[]
  sessions: ExplorerSession[]
  traces: ExplorerTrace[]
}
export interface ExplorerDriver {
  driver: LapDriver
  name: string
  quali_position: number | null
  race_position: number | null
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
export interface ExplorerLap {
  compound: string | null
  id: string
  kind: string
  lap: number | null
  lap_time_s: number
  number: string
  pit_in: boolean
  pit_out: boolean
  position: number | null
  run: number | null
  segment: string | null
  session: string
  stint: number | null
  track_status: string | null
  traffic: boolean
  tyre_life: number | null
}
export interface ExplorerSession {
  left_out: string[]
  length_m: number
  sector1_m: number | null
  sector2_m: number | null
  session: string
  wet: boolean
}
export interface ExplorerTrace {
  brake: (number | null)[]
  gear: (number | null)[]
  height_m: (number | null)[]
  id: string
  length_m: number
  speed: number[]
  step_m: number
  throttle: number[]
  time_s: number[]
}
