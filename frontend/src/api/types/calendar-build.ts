/* Generated from contracts/api/v1/calendar-build.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarBuild {
  cycle_years: number
  problems: string[]
  publishable: boolean
  seasons: BuiltSeason[]
}
export interface BuiltSeason {
  best: BuiltRoute | null
  broken: string[]
  gap_km: number
  infeasible: string | null
  more_km: number | null
  proved: boolean
  timed_out: boolean
  user: BuiltRoute | null
  venues: string[]
  year: number
}
export interface BuiltRoute {
  races: BuiltRace[]
  total_km: number
}
export interface BuiltRace {
  circuit: string
  leg_km: number
  warnings: string[]
  weekend: number
}
