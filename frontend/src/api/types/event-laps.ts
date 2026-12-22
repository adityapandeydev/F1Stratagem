/* Generated from contracts/api/v1/event-laps.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventLaps {
  columns: LapColumns
  count: number
  drivers: LapsDriver[]
  event: Event
  session: string
}
export interface LapColumns {
  clean: boolean[]
  compound: (string | null)[]
  deleted: boolean[]
  driver: string[]
  fresh_tyre: (boolean | null)[]
  gap_ahead_s: (number | null)[]
  lap: number[]
  lap_end_s: (number | null)[]
  lap_time_s: (number | null)[]
  pit_in: boolean[]
  pit_out: boolean[]
  position: (number | null)[]
  sector1_s: (number | null)[]
  sector2_s: (number | null)[]
  sector3_s: (number | null)[]
  speed_trap: (number | null)[]
  stint: (number | null)[]
  track_status: (string | null)[]
  tyre_age: (number | null)[]
  vs_field_s: (number | null)[]
}
export interface LapsDriver {
  behind_s: number | null
  code: string
  id: string
  number: string
  place: number | null
  team: TeamRef
  vs_field_s: number | null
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
