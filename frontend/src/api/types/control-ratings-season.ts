/* Generated from contracts/api/v1/control-ratings-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface ControlRatingsSeason {
  races: ControlRaceRow[]
  season: number
  standings: RatingSeasonDriver[]
}
export interface ControlRaceRow {
  approval_note: string
  approved_at: string | null
  circuit_code: string
  date: string
  event_key: string
  name: string
  not_rated: number
  published: boolean
  rated: number
  reviews: number
  round: number
  to_review: number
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
