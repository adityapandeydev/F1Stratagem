/* Generated from contracts/api/v1/season-saturday-sunday.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonSaturdaySunday {
  as_of: string | null
  lap_s: number
  races: SatSunRace[]
  season: number
  teams: SatSunSeason[]
}
export interface SatSunRace {
  event_key: string
  lap_s: number
  round: number
  teams: SatSunTeam[]
}
export interface SatSunTeam {
  quali_pct: number
  race_pct: number
  shift_pct: number
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
export interface SatSunSeason {
  quali_pct: number
  race_pct: number
  races: number
  shift_pct: number
  team: TeamRef
}
