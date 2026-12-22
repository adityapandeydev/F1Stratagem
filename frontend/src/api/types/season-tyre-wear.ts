/* Generated from contracts/api/v1/season-tyre-wear.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonTyreWear {
  drivers: SeasonWear[]
  races: SeasonWearRace[]
  season: number
  teams: SeasonWear[]
}
export interface SeasonWear {
  driver?: LapDriver | null
  races: number
  regular: boolean
  se_s: number
  stints: number
  team: TeamRef
  vs_s: number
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
export interface SeasonWearRace {
  compounds: CompoundWear[]
  dry_s: number | null
  event_key: string
  lost_20_s: number | null
  reason: string
  round: number
  softest_worst: boolean | null
}
export interface CompoundWear {
  compound: string
  rate_s: number
  stints: number
}
