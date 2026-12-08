/* Generated from contracts/api/v1/calendar-document.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarDocument {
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
