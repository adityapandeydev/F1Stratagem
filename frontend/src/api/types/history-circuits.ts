/* Generated from contracts/api/v1/history-circuits.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface HistoryCircuits {
  calendar_season: number
  entries: CircuitEntry[]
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
