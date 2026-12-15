/* Generated from contracts/api/v1/career.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Career {
  as_of_event: string
  best: CareerBest | null
  driver: DriverRef
  seasons: CareerSeason[]
  session: string
  typical: CareerPeak
}
export interface CareerBest {
  first: number
  first_year: number
  last: number
  last_year: number
  year_hi: number
  year_lo: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface CareerSeason {
  comparisons: number
  gap: Ranged | null
  reason: string | null
  season: number
  team: TeamRef
  typical: Ranged | null
  year: number
}
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface CareerPeak {
  at: number
  drivers: number
  hi: number
  lo: number
}
