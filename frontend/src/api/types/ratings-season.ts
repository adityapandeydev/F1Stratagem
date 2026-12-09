/* Generated from contracts/api/v1/ratings-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface RatingsSeason {
  as_of_event: string
  drivers: RatingSeasonDriver[]
  races: RatingRace[]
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
  consistency: number
  defending: number
  overall: number
  overtaking: number
  qualifying: number
  race_pace: number
  racecraft: number
  result: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface RatingRace {
  date: string
  event_key: string
  name: string
  round: number
}
