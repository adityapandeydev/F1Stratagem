/* Generated from contracts/api/v1/season-undercuts.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonUndercuts {
  all: UndercutSummary
  best: UndercutRace | null
  odds: UndercutOdds
  races: UndercutRace[]
  season: number
  teams: UndercutTeam[]
}
export interface UndercutSummary {
  gain_s: number | null
  overcuts: number
  overcuts_worked: number
  pairs: number
  races: number
  undercuts: number
  undercuts_worked: number
}
export interface UndercutRace {
  event_key: string
  round: number
  summary: UndercutSummary
}
export interface UndercutOdds {
  circuits: UndercutCircuit[]
  few: number
  gaps: UndercutBand[]
  min_tried: number
  overcuts: Share
  since: number
  undercuts: Share
  waits: UndercutBand[]
}
export interface UndercutCircuit {
  code: string
  drawing: string
  place: string
  worked: Share
}
export interface Share {
  high: number
  k: number
  low: number
  n: number
}
export interface UndercutBand {
  from: number
  to: number
  worked: Share
}
export interface UndercutTeam {
  first_stops: number
  gain_s: number | null
  overcuts: number
  overcuts_worked: number
  team: TeamRef
  undercuts: number
  undercuts_worked: number
}
export interface TeamRef {
  id: string
  name: string
}
