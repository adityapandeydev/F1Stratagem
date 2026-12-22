/* Generated from contracts/api/v1/circuit-races.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CircuitRaces {
  circuit_id: string
  circuits: number
  known: number
  measured: number
  neutral: number
  passes: number | null
  pit_loss_s: number | null
  pit_races: number
  place: number
  safety_car: number
  turns: string[]
  usual: UsualTyres | null
  winners: WinnerHere[]
  won: number
}
export interface UsualTyres {
  cars: number
  compounds: string[]
  of: number
  season: number
}
export interface WinnerHere {
  driver: string
  event_key: string
  grid: number | null
  season: number
  team: string
}
