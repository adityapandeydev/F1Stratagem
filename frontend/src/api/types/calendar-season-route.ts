/* Generated from contracts/api/v1/calendar-season-route.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarSeasonRoute {
  broken: string[]
  gap_km: number
  proved: boolean
  raced: RouteStop[]
  races: number
  real_km: number
  season: number
  shortest: RouteStop[]
  shortest_km: number | null
  why: string | null
}
export interface RouteStop {
  circuit: string
  country: string
  date: string | null
  leg_km: number
  locality: string
  weekend: number
}
