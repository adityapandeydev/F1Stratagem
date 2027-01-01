/* Generated from contracts/api/v1/tenth-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TenthSeason {
  drivers: TenthDriver[]
  rounds: TenthRound[]
  season: number
  years: TenthYear[]
}
export interface TenthDriver {
  career: TenthYear[]
  code: string
  driver: DriverRef
  each: TenthGained[]
  gained: number
  most: number
  next: number
  places: number
  poles: number
  qualifyings: number
  step: number
  team: TeamRef
}
export interface TenthYear {
  places: number
  qualifyings: number
  season: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface TenthGained {
  next: boolean
  place: number
  round: number
  to: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface TenthRound {
  event_key: string
  name: string
  round: number
  through: number[]
}
