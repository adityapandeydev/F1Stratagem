/* Generated from contracts/api/v1/held-off-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface HeldOffSeason {
  as_of_event: string
  drivers: HeldOffSeason1[]
  races: string[]
  season: number
}
export interface HeldOffSeason1 {
  best: HeldOffRace[]
  code: string
  driver: DriverRef
  held: number
  laps: number
  likely: number
  lost: number
  races: number
  step: number
  team: TeamRef
}
export interface HeldOffRace {
  by: HeldOffBy[]
  event_key: string
  excluded: boolean
  finish: number | null
  held: number
  laps: number
  likely: number
  lost: number
  name: string
  out: boolean
}
export interface HeldOffBy {
  driver: string
  laps: number
  teammate: boolean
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
