/* Generated from contracts/api/v1/event-corners.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventCorners {
  brake_level_m: number
  drivers: CornerDriver[]
  event: Event
  layout: string
  left_out: string[]
  length_m: number | null
  level_s: number
  measured: boolean
  reason: string
  sections: CornerSection[]
  sector1_m: number | null
  sector2_m: number | null
  session: string
  turns: CornerTurn[]
}
export interface CornerDriver {
  by_kind: {
    [k: string]: number
  }
  driver: LapDriver
  gap_s: number
  gaps_s: number[]
  lap_time_s: number
  times_s: number[]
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
export interface CornerSection {
  best: string[]
  end_m: number
  index: number
  kind: string
  max_speed: number
  min_speed: number
  start_m: number
  turns: string[]
}
export interface CornerTurn {
  best: number
  brake_best: string[]
  brake_m: (number | null)[]
  distance_m: number
  entry_speed: (number | null)[]
  kind: string
  record: TurnBest | null
  seasons: TurnBest[]
  speeds: (number | null)[]
  turn: string
}
export interface TurnBest {
  code: string
  event_key: string
  season: number
  session: string
  speed: number
  team: TeamRef
}
