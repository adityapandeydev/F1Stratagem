/* Generated from contracts/api/v1/history-directory.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface HistoryDirectory {
  as_of_event: string
  current_season: number
  entries: DirectoryEntry[]
  kind: string
}
export interface DirectoryEntry {
  active: boolean
  champions: number
  constructor_title_years: number[]
  current: CurrentStanding | null
  drivers: number
  entries: number
  fastest_laps: number | null
  first_season: number
  id: string
  last_season: number
  last_team: Ref | null
  name: string
  nationality: string
  podiums: number
  points: number
  poles: number
  runner_ups: number
  seasons: CareerSeason[]
  starts: number
  title_years: number[]
  titles: number
  winners: number
  wins: number
  years: EngineYear[]
}
export interface CurrentStanding {
  points: number
  position: number | null
  team: Ref | null
}
export interface Ref {
  id: string
  name: string
}
export interface CareerSeason {
  races: number
  season: number
  team: Ref | null
  wins: number
}
export interface EngineYear {
  races: number
  season: number
  winners: EngineWinner[]
  wins: number
}
export interface EngineWinner {
  driver: Ref
  team: Ref
  wins: number
}
