/* Generated from contracts/api/v1/same-car.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SameCar {
  as_of: string
  careers: SameCar1[]
  first_season: number
  last_season: number
  seasons: SameCar1[]
}
export interface SameCar1 {
  average: number
  driver: DriverRef
  earlier: number
  first: number
  high: number
  last: number
  low: number
  place: number
  starts: number
  team: TeamRef
  wins: number
  won: SameCarWins[]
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
export interface SameCarWins {
  season: number
  team: string
  wins: number
}
