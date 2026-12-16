/* Generated from contracts/api/v1/season-pit-stops.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonPitStops {
  costs: StopCosts
  crews: PitCrews
  races: SeasonPitRace[]
  season: number
}
export interface StopCosts {
  cheapest: StopCostAt | null
  dearest: StopCostAt | null
  needed: number
  sc: StopSaving
  vsc: StopSaving
}
export interface StopCostAt {
  event_key: string
  loss_s: number
}
export interface StopSaving {
  races: number
  saved_s: number | null
}
export interface PitCrews {
  crews: PitCrew[]
  early: number
  min_stops: number
  penalties: number
  repairs: number
  repairs_over_s: number
  second_cars: number
  slow_over_s: number
  slow_share: Share
}
export interface PitCrew {
  lost_s: number
  seasons: CrewSeason[]
  slow: number
  slow_share: Share
  stops: CrewStop[]
  team: TeamRef
  typical_s: number
}
export interface CrewSeason {
  season: number
  stops: number
  team: TeamRef
  typical_s: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface Share {
  high: number
  k: number
  low: number
  n: number
}
export interface CrewStop {
  driver: string
  lap: number
  race: string
  round: number
  slow: boolean
  vs_s: number
}
export interface SeasonPitRace {
  drawing: string
  event_key: string
  medians: PitMedian[]
  round: number
}
export interface PitMedian {
  condition: string
  loss_s: number | null
  pit_lane_s: number | null
  priced: number
  stops: number
}
