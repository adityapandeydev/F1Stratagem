/* Generated from contracts/api/v1/driver-swap-simulation.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverSwapSimulation {
  as_of_event: string
  car: SimulatedSeat | null
  draws: number
  own: SimulatedOwn | null
  real: SwapReal | null
  reason: string | null
  status: string
}
export interface SimulatedSeat {
  average_finish: number | null
  places: number[]
  points: number | null
  races: number
  retired: number
  total: SimulatedSeason | null
}
export interface SimulatedSeason {
  place: number
  points: number
  points_hi: number
  points_lo: number
  title: number
}
export interface SimulatedOwn {
  average_finish: number | null
  places: number[]
  points: number | null
  races: number
  retired: number
  season: number
  team: TeamRef
  total: SimulatedSeason | null
}
export interface TeamRef {
  id: string
  name: string
}
export interface SwapReal {
  driver: DriverRef
  place: number | null
  points: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
