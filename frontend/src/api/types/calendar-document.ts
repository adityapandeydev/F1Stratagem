/* Generated from contracts/api/v1/calendar-document.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarDocument {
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
