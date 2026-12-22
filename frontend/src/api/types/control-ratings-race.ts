/* Generated from contracts/api/v1/control-ratings-race.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface ControlRatingsRace {
  drivers: ControlDrive[]
  race: ControlRaceRow
  rules: RatingRule[]
  season: number
}
export interface ControlDrive {
  categories: RatingCategory[]
  computed: ControlComputed
  driver: DriverRef
  overall: number | null
  rated: boolean
  reviews: RatingReview[]
  status: string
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
export interface ControlComputed {
  categories: {
    [k: string]: number | null
  }
  overall: number | null
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface RatingReview {
  category: string
  note: string
  reason: string
  score: number | null
  updated_at: string
}
export interface TeamRef {
  id: string
  name: string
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
export interface RatingRule {
  average: number
  key: string
  neutral: number
  own_mistake: number
  season_races: number
  weight: number
}
