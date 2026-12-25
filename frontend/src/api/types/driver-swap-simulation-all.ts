/* Generated from contracts/api/v1/driver-swap-simulation-all.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverSwapSimulationAll {
  as_of_event: string
  draws: number
  races: number
  reason: string | null
  rows: SwapSimulatedRow[]
  status: string
}
export interface SwapSimulatedRow {
  cells: SwapSimulatedCell[]
  driver: string
  season: number
}
export interface SwapSimulatedCell {
  average_finish: number | null
  car: string
  own: boolean
  points: number
  replaces: DriverRef
  title: number | null
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
