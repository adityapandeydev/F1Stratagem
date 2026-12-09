/* Generated from contracts/api/v1/driver-swap-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverSwapSeason {
  as_of_event: string
  cars: SwapCar[]
  drivers: SwapDriver[]
  order_basis: string
  season: number
  seasons: number[]
}
export interface SwapCar {
  engine: string | null
  place: number | null
  seats: SwapSeat[]
  team: TeamRef
}
export interface SwapSeat {
  driver: DriverRef
  quali_sessions: number
  race_sessions: number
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
export interface SwapDriver {
  code: string | null
  driver: DriverRef
  number: string | null
  quali_skill: boolean
  race_skill: boolean
  starts: number
  team: TeamRef
}
