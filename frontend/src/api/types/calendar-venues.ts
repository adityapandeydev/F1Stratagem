/* Generated from contracts/api/v1/calendar-venues.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarVenues {
  rules: Rules
  venues: Venue[]
}
export interface Rules {
  blocked_cold_share: number
  first_weekend: string
  last_weekend: string
  max_in_a_row: number
  max_races: number
  max_rotation: number
  max_rotation_slot_share: number
  min_races: number
  min_rotation: number
  recent_years: number
  rest_after_other: number
  rest_after_triple: number
  summer_break_weekends: number
  unique_venues: boolean
  warn_extreme_heat_share: number
  warn_heat_share: number
}
export interface Venue {
  bacinger_id: string | null
  climate: ClimateWeek[]
  climate_source: string
  code: string
  country: string
  country_code: string
  drawing: string | null
  id: string
  last_layout: string | null
  last_season: number
  latitude: number | null
  length_km: number | null
  locality: string
  longitude: number | null
  name: string
  races: number
  recent: boolean
  timezone: string | null
  unavailable: string | null
}
export interface ClimateWeek {
  cold_share: number
  extreme_heat_share: number
  heat_share: number
  rain_day_share: number
  status: string
  tmax_median: number
  tmin_median: number
  week: number
  why: string[]
}
