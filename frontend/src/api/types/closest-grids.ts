/* Generated from contracts/api/v1/closest-grids.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface ClosestGrids {
  as_of_event: string
  seasons: GridSeason[]
  session: string
}
export interface GridSeason {
  events: number
  last: GridPlace
  middle: GridPlace
  season: number
  teams: GridTeam[]
  weak: boolean
}
export interface GridPlace {
  gap: Ranged
  rank: number
  rank_hi: number
  rank_lo: number
  seconds: number
}
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
export interface GridTeam {
  pct: number
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
