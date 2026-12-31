/* Generated from contracts/api/v1/comebacks.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Comebacks {
  as_of_event: string
  checks: ChanceCheck[]
  comebacks: ChanceExtreme[]
  from: number
  lost: ChanceExtreme[]
  races: number
  seasons: TurningSeason[]
}
export interface ChanceCheck {
  said: number
  won: number
}
export interface ChanceExtreme {
  chance: number
  driver: ChanceDriver
  event_key: string
  finish: number | null
  grid: number
  lap: number
  laps: number
  name: string
  place: number | null
  round: number
  running: number
  season: number
}
export interface ChanceDriver {
  code: string
  driver: DriverRef
  step: number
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
export interface TurningSeason {
  middle: number
  season: number
  team: TeamRef
  turns: TurningDate[]
  wins: number
}
export interface TurningDate {
  event_key: string
  lap: number
  laps: number
  name: string
  winner: string
}
