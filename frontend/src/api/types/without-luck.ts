/* Generated from contracts/api/v1/without-luck.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface WithoutLuck {
  drivers: LuckDriver[]
  known: number
  moments: LuckMoment[]
  over: boolean
  rounds: LuckRound[]
  season: number
  sets: LuckSet[]
  teams: LuckTeam[]
}
export interface LuckDriver {
  code: string
  driver: DriverRef
  place: number | null
  points: number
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
export interface LuckMoment {
  after: number | null
  before: number | null
  driver: string
  event_key: string
  gain: number
  grid: number | null
  kind: number
  lap: number
  laps: number
  seconds: number | null
  team: string
  what: string
}
export interface LuckRound {
  circuit_code: string
  event_key: string
  name: string
  round: number
}
export interface LuckSet {
  drivers: LuckySeason[]
  teams: LuckySeason[]
  undone: number
}
export interface LuckySeason {
  high: number
  id: string
  low: number
  points: number
  races: number[]
  title: number
}
export interface LuckTeam {
  place: number | null
  points: number
  team: TeamRef
}
