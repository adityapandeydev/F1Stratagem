/* Generated from contracts/api/v1/season-traffic.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonTraffic {
  consistency_min_races: number
  drivers: SeasonTraffic1[]
  season: number
  season_races: number
  teams: SeasonTraffic1[]
}
export interface SeasonTraffic1 {
  clear_share: number
  close_share: number
  consistency_allowed_s?: number | null
  consistency_place?: number | null
  consistency_races: number
  consistency_sd_s?: number | null
  driver?: LapDriver | null
  family_name?: string
  lost_median_race_s: number
  lost_per_lap_s: number | null
  lost_s: number
  races: number
  racing_laps: number
  regular: boolean
  team: TeamRef
}
export interface LapDriver {
  code: string
  id: string
  number: string
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
