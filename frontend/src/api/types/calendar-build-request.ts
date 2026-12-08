/* Generated from contracts/api/v1/calendar-build-request.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarBuildRequest {
  first_season: number
  lines: number[]
  permanent: string[]
  rotations: string[][]
  search: boolean
  seasons: UserSeason[]
}
export interface UserSeason {
  races: UserRace[]
  season: number
}
export interface UserRace {
  circuit: string
  date: string
}
