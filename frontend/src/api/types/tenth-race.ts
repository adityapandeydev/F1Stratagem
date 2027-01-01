/* Generated from contracts/api/v1/tenth-race.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TenthRace {
  drivers: TenthCar[]
  event: Event
  parts: TenthPart[]
  years: TenthYear[]
}
export interface TenthCar {
  career: TenthYear[]
  code: string
  driver: DriverRef
  next: boolean
  part: number
  past: string[]
  place: number
  step: number
  team: TeamRef
  time_ms: number | null
  to: number | null
}
export interface TenthYear {
  places: number
  qualifyings: number
  season: number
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
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface TenthPart {
  first: number
  last: number
  part: number
  through: TenthThrough | null
}
export interface TenthThrough {
  driver: string
  time_ms: number
}
