/* Generated from contracts/api/v1/season-stats.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonStats {
  as_of: Event
  entity: string
  rows: EntityStat[]
  season: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface EntityStat {
  counts: Counts
  event_key: string
  id: string
  name: string
}
export interface Counts {
  best_finish: number | null
  best_grid: number | null
  classified: number
  disqualifications: number
  entries: number
  fastest_laps: number | null
  laps: number
  one_twos: number
  podiums: number
  points: number
  points_finishes: number
  poles: number
  retirements: number
  runner_ups: number
  sprint_podiums: number
  sprint_starts: number
  sprint_wins: number
  starts: number
  titles: number
  wins: number
}
