/* Generated from contracts/api/v1/driver-swap-matrix.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverSwapMatrix {
  as_of_event: string
  cars: SwapMatrixCar[]
  quali_field: number
  race_field: number
  round: number | null
  rows: SwapMatrixRow[]
  season: number
  simulation: SimulationStatus
}
export interface SwapMatrixCar {
  engine: string | null
  lead: DriverRef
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
export interface SwapMatrixRow {
  cells: SwapCell[]
  driver: DriverRef
  season: number
  team: TeamRef
  visitor: boolean
}
export interface SwapCell {
  own: boolean
  quali_pct: number | null
  quali_rank: number | null
  race_pct: number | null
  race_rank: number | null
}
export interface SimulationStatus {
  available: boolean
  reason: string
}
