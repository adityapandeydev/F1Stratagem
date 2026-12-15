/* Generated from contracts/api/v1/calendar-saved.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarSaved {
  author: string
  check: BuildResponse
  document: Document
  featured: boolean
  id: number
  mine: boolean
  revision: number
  status: string
  updated: string
}
export interface BuildResponse {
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
export interface Document {
  permanent: string[]
  philosophy: string
  rotations: string[][]
  seasons: UserSeason[]
  title: string
}
export interface UserSeason {
  races: UserRace[]
  year: number
}
export interface UserRace {
  circuit: string
  weekend: number
}
