/* Generated from contracts/api/v1/circuit-leaderboard.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CircuitLeaderboard {
  circuit_id: string
  current_season: number
  entity: string
  from: number
  rows: CircuitRecord[]
  to: number
}
export interface CircuitRecord {
  counts: Counts
  current: boolean
  id: string
  last_season: number
  name: string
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
