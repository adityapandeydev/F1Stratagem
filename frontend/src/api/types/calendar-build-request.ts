/* Generated from contracts/api/v1/calendar-build-request.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarBuildRequest {
  permanent: string[]
  rotations: string[][]
  seasons: UserSeason[]
}
export interface UserSeason {
  races: UserRace[]
  year: number
}
export interface UserRace {
  circuit: string
  weekend: number
}
