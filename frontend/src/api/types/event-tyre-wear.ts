/* Generated from contracts/api/v1/event-tyre-wear.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventTyreWear {
  compounds: RaceCompound[]
  event: Event
  reason: string
  session: string
  stints: StintWear[]
}
export interface RaceCompound {
  compound: string
  range_s: number | null
  rate_s: number
  stints: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface StintWear {
  age_from: number
  age_to: number
  compound: string
  driver: LapDriver
  first_lap: number
  fresh_tyre: boolean | null
  laps: number
  last_lap: number
  rate_s: number
  se_s: number
  stint: number
  vs_compound_s: number
}
export interface LapDriver {
  code: string
  id: string
  number: string
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
