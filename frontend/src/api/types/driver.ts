/* Generated from contracts/api/v1/driver.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Driver {
  as_of: Event
  career: Counts
  driver: DriverProfile
  first_event: Event
  last_event: Event
  seasons: DriverSeason[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface Counts {
  best_finish: number | null
  best_grid: number | null
  car_starts: number
  classified: number
  disqualifications: number
  entries: number
  fastest_laps: number | null
  finish_n: number
  finish_sum: number
  gained_n: number
  gained_sum: number
  grid_n: number
  grid_sum: number
  laps: number
  one_twos: number
  podiums: number
  points: number
  points_finishes: number
  poles: number
  quali_n: number
  quali_sum: number
  retirements: number
  runner_ups: number
  sprint_podiums: number
  sprint_starts: number
  sprint_wins: number
  starts: number
  titles: number
  top10s: number
  wins: number
  worst_finish: number | null
}
export interface DriverProfile {
  code: string | null
  date_of_birth: string | null
  family_name: string
  given_name: string
  id: string
  nationality: string | null
}
export interface DriverSeason {
  championship_points: number | null
  constructors: Ref[]
  counts: Counts
  position: number | null
  position_text: string | null
  season: number
}
export interface Ref {
  id: string
  name: string
}
