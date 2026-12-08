/* Generated from contracts/api/v1/season-pit-stops.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonPitStops {
  races: SeasonPitRace[]
  season: number
  teams: SeasonPitTeam[]
}
export interface SeasonPitRace {
  event_key: string
  medians: PitMedian[]
  round: number
}
export interface PitMedian {
  condition: string
  loss_s: number | null
  pit_lane_s: number | null
  stops: number
}
export interface SeasonPitTeam {
  long_stops: number
  stops: number
  team: TeamRef
  vs_race_s: number | null
}
export interface TeamRef {
  id: string
  name: string
}
