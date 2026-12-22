/* Generated from contracts/api/v1/car-and-drivers.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CarAndDrivers {
  event: Event | null
  season: number
  session: string
  skills_before: Event | null
  teams: CarAndDrivers1[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface CarAndDrivers1 {
  car_pct: number | null
  car_s: number | null
  drivers: CarDriverRow[]
  gained: number | null
  races: number
  shared: number
  team: TeamRef
  team_pct: number
  team_s: number | null
}
export interface CarDriverRow {
  driver: DriverRef
  races: number
  skill_pct: number | null
  skill_s: number | null
  skill_sd_pct: number | null
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface TeamRef {
  id: string
  name: string
}
