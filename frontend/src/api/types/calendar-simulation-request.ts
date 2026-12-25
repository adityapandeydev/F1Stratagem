/* Generated from contracts/api/v1/calendar-simulation-request.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarSimulationRequest {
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
