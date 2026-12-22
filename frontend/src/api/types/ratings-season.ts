/* Generated from contracts/api/v1/ratings-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface RatingsSeason {
  as_of_event: string
  drivers: RatingSeasonDriver[]
  races: RatingRace[]
  rules: RatingRule[]
  season: number
}
export interface RatingSeasonDriver {
  driver: DriverRef
  races: number
  scores: RatingScores
  team: TeamRef
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface RatingScores {
  consistency: number | null
  defending: number | null
  overall: number
  overtaking: number | null
  qualifying: number | null
  race_pace: number | null
  racecraft: number | null
  result: number | null
}
export interface TeamRef {
  id: string
  name: string
}
export interface RatingRace {
  circuit_code: string
  date: string
  event_key: string
  name: string
  round: number
}
export interface RatingRule {
  average: number
  key: string
  neutral: number
  season_races: number
  weight: number
}
