/* Generated from contracts/api/v1/ratings-race.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface RatingsRace {
  drivers: RatingRaceDriver[]
  race: RatingRace
  races: RatingRace[]
  rules: RatingRule[]
  season: number
}
export interface RatingRaceDriver {
  categories: RatingCategory[]
  driver: DriverRef
  overall: number | null
  rated: boolean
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
export interface DriverRef {
  id: string
  name: string
  segment?: string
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
  own_mistake: number
  season_races: number
  weight: number
}
