/* Generated from contracts/api/v1/ratings-race.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface RatingsRace {
  drivers: RatingRaceDriver[]
  race: RatingRace
  races: RatingRace[]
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
  score: number | null
  weight: number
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
  date: string
  event_key: string
  name: string
  round: number
}
