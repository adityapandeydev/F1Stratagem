/* Generated from contracts/api/v1/season-development.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonDevelopment {
  min_races: number
  parts_reason: string
  season: number
  views: DevelopmentView[]
}
export interface DevelopmentView {
  clear: number
  gained: string | null
  lap_s: number
  lost: string | null
  rounds: DevelopmentRound[]
  shown: number
  teams: DevelopmentTeam[]
  view: string
}
export interface DevelopmentRound {
  event_key: string
  quickest: TeamRef | null
  round: number
  third: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface DevelopmentTeam {
  change: number | null
  clear: boolean
  first: DevelopmentThird
  hi: number | null
  last: DevelopmentThird
  lo: number | null
  middle: DevelopmentThird
  parts: number | null
  races: DevelopmentRace[]
  reason: string
  team: TeamRef
}
export interface DevelopmentThird {
  gap: number | null
  races: number
}
export interface DevelopmentRace {
  gap: number
  round: number
}
