/* Generated from contracts/api/v1/title-chances.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TitleChances {
  as_of: Race | null
  constructors: Title[]
  drivers: Title[]
  if_wins: IfWins[]
  issued_at: string
  next: Race | null
  races_left: number
  season: number
  simulated_seasons: number
  sprints_left: number
}
export interface Race {
  event_key: string
  name: string
  round: number
}
export interface Title {
  can_win: boolean
  chance: number
  code: string
  final: number
  high: number
  id: string
  low: number
  name: string
  points: number
  short: string
  team: string
}
export interface IfWins {
  chance: number
  id: string
  titles: TitleChance[]
}
export interface TitleChance {
  chance: number
  id: string
}
