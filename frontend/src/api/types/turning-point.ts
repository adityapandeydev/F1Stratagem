/* Generated from contracts/api/v1/turning-point.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TurningPoint {
  checks: ChanceCheck[]
  drivers: RaceChance[]
  event: Event
  from: number
  laps: number
  neutral: Neutralisation[]
  ranked: number
  reason: string
  runs: ChanceRun[]
  turn: Turn
  winner: string
}
export interface ChanceCheck {
  said: number
  won: number
}
export interface RaceChance {
  best: number
  best_lap: number
  chances: number[]
  code: string
  driver: DriverRef
  finish: number | null
  grid: number
  low: number | null
  low_lap: number | null
  places: number[]
  rank: number
  step: number
  stops: number[]
  team: TeamRef
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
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
export interface Neutralisation {
  from_lap: number | null
  kind: string
  to_lap: number | null
}
export interface ChanceRun {
  after: number
  before: number
  driver: string
  from: number
  other: string | null
  other_stops: number
  out: string[]
  place_after: number | null
  place_before: number | null
  slow: boolean
  stops: number
  to: number
}
export interface Turn {
  cause: string
  from: string | null
  lap: number
}
