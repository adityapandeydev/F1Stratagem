/* Generated from contracts/api/v1/weekend-forecast.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface WeekendForecast {
  drivers: Driver[]
  qualifying: Moment[]
  race: Moment[]
  round: number
  season: number
}
export interface Driver {
  code: string
  id: string
  name: string
  short: string
  team: string
}
export interface Moment {
  dry: Version | null
  expected: string
  information_until: string | null
  issued_at: string | null
  label: string
  rain_mm: number | null
  route: string
  short: string
  simulated: number
  state: string
  wet: Version | null
}
export interface Version {
  drivers: Chances[]
}
export interface Chances {
  high: number
  id: string
  low: number
  out: number | null
  places: number[]
  podium: number
  points: number | null
  ten: number
  win: number
}
