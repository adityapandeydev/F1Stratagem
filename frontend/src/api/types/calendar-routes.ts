/* Generated from contracts/api/v1/calendar-routes.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarRoutes {
  seasons: SeasonRouteSummary[]
}
export interface SeasonRouteSummary {
  gap_km: number
  proved: boolean
  races: number
  real_km: number
  season: number
  shortest_km: number | null
  why: string | null
}
