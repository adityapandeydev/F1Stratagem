/* Generated from contracts/api/v1/constructor.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Constructor {
  as_of: Event
  career: Counts
  constructor: ConstructorProfile
  first_event: Event
  last_event: Event
  seasons: ConstructorSeason[]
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
export interface ConstructorProfile {
  id: string
  name: string
  nationality: string | null
}
export interface ConstructorSeason {
  championship_points: number | null
  counts: Counts
  drivers: Ref[]
  position: number | null
  position_text: string | null
  season: number
}
export interface Ref {
  id: string
  name: string
}
