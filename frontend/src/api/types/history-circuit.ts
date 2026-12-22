/* Generated from contracts/api/v1/history-circuit.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface HistoryCircuit {
  circuit: CircuitEntry
  constructor_wins: CircuitWinner[]
  driver_wins: CircuitWinner[]
  layouts: LayoutSpan[]
  longer_km: number | null
  pole_wins: number
  races: CircuitRace[]
  with_pole: number
}
export interface CircuitEntry {
  active: boolean
  circuit_type: string | null
  code: string
  country: string
  direction: string | null
  drawing: string | null
  first_season: number | null
  id: string
  last_season: number | null
  layouts: number
  length_km: number | null
  locality: string
  map: string
  name: string
  races: number
  top_winner: Tally | null
  turns: number | null
}
export interface Tally {
  count: number
  id: string
  name: string
  season: number
  team: Ref
}
export interface Ref {
  id: string
  name: string
}
export interface CircuitWinner {
  id: string
  name: string
  wins: CircuitWin[]
}
export interface CircuitWin {
  event_key: string
  race: string
  season: number
  team: Ref
}
export interface LayoutSpan {
  circuit_type: string
  direction: string
  drawing: string
  first_season: number
  last_season: number
  layout_id: string
  length_km: number | null
  map: string
  races: number
  turns: number | null
}
export interface CircuitRace {
  date: string
  event_key: string
  layout_id: string
  name: string
  pole: Achiever | null
  round: number
  season: number
  winners: Achiever[]
}
export interface Achiever {
  constructor: Ref
  driver: Driver
  time: string | null
}
export interface Driver {
  code: string | null
  family_name: string
  given_name: string
  id: string
  nationality: string | null
  number: string | null
}
