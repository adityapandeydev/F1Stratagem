/* Generated from contracts/api/v1/turning-point-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TurningPointSeason {
  checks: ChanceCheck[]
  early: number
  facts: TurningFacts | null
  never: number
  none: TurningBlank[]
  races: TurningRace[]
  season: number
}
export interface ChanceCheck {
  said: number
  won: number
}
export interface TurningFacts {
  latest: TurningRace | null
  lost: ChanceExtreme | null
  never: NeverInDoubt | null
  surprise: ChanceExtreme | null
}
export interface TurningRace {
  event_key: string
  favourites: Favourite[]
  laps: number
  name: string
  round: number
  turn: number
  winner: ChanceDriver
}
export interface Favourite {
  code: string
  driver: DriverRef
  from: number
  step: number
  team: TeamRef
  to: number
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
export interface ChanceDriver {
  code: string
  driver: DriverRef
  step: number
  team: TeamRef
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
export interface NeverInDoubt {
  code: string
  driver: DriverRef
  races: number
  step: number
  team: TeamRef
}
export interface TurningBlank {
  event_key: string
  name: string
  reason: string
}
