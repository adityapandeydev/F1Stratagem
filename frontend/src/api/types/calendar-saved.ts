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
  season: number
  user: BuiltRoute | null
  venues: string[]
}
export interface BuiltRoute {
  races: BuiltRace[]
  total_km: number
}
export interface BuiltRace {
  circuit: string
  date: string
  leg_km: number
  warnings: string[]
}
export interface Document {
  first_season: number
  permanent: string[]
  philosophy: string
  rotations: string[][]
  seasons: UserSeason[]
  title: string
}
export interface UserSeason {
  races: UserRace[]
  season: number
}
export interface UserRace {
  circuit: string
  date: string
}
