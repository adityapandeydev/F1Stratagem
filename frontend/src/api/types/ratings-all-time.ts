/* Generated from contracts/api/v1/ratings-all-time.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface RatingsAllTime {
  as_of_event: string
  drivers: AllTimeDriver[]
  leaders: AllTimeLeader[]
  race: string
  season: number
  unranked: number
}
export interface AllTimeDriver {
  at: number[]
  below_peak: number
  collisions: number
  driver: DriverRef
  finished: number
  first_season: number
  last_season: number
  line: number[]
  not_own: number
  now: AllTimeMark
  own_mistakes: number
  peak: AllTimeMark
  races: number
  racing: boolean
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface AllTimeMark {
  hi: number
  lo: number
  race: string
  rating: number
  season: number
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
export interface AllTimeLeader {
  driver: DriverRef
  rating: number
  season: number
  team: TeamRef
}
