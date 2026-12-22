/* Generated from contracts/api/v1/ratings-drives.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface RatingsDrives {
  rules: RatingRule[]
  seasons: RatingDriveSeason[]
}
export interface RatingRule {
  average: number
  key: string
  neutral: number
  own_mistake: number
  season_races: number
  weight: number
}
export interface RatingDriveSeason {
  clear: boolean
  drives: RatingDrive[]
  races: number
  rated: number
  running: boolean
  season: number
  share: number
}
export interface RatingDrive {
  categories: RatingCategory[]
  driver: DriverRef
  facts: RatingDriveFacts
  overall: number
  race: RatingRace
  team: TeamRef
}
export interface RatingCategory {
  basis: string
  detail: string
  key: string
  review: RatingReason | null
  score: number | null
  weight: number
}
export interface RatingReason {
  note: string
  reason: string
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface RatingDriveFacts {
  expected_finish: number
  finish: number
  grid: number | null
  lost: number
  lost_likely: number
  pace_pct: number | null
  passes: number
  passes_likely: number
  pressed_laps: number
  wet: boolean
}
export interface RatingRace {
  circuit_code: string
  date: string
  event_key: string
  name: string
  round: number
}
export interface TeamRef {
  id: string
  name: string
}
