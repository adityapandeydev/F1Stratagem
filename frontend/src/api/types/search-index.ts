/* Generated from contracts/api/v1/search-index.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SearchIndex {
  circuits: SearchCircuit[]
  drivers: SearchDriver[]
  races: SearchRace[]
  season: number
  seasons: SearchSeason[]
  teams: SearchTeam[]
}
export interface SearchCircuit {
  code: string
  country: string
  drawing: string | null
  first_season: number | null
  id: string
  last_season: number | null
  locality: string
  name: string
  races: number
}
export interface SearchDriver {
  code: string | null
  family: string
  first_season: number
  id: string
  last_season: number
  name: string
  nationality: string
  number: string | null
  poles: number
  position: number | null
  starts: number
  team: Ref | null
  titles: number
  wins: number
}
export interface Ref {
  id: string
  name: string
}
export interface SearchRace {
  circuit_id: string
  date: string
  margin: string | null
  name: string
  round: number
  season: number
  second: string | null
  winners: string[]
}
export interface SearchSeason {
  champion: Ref | null
  leader: Ref | null
  rounds: number
  season: number
}
export interface SearchTeam {
  first_season: number
  id: string
  last_season: number
  name: string
  poles: number
  starts: number
  titles: number
  wins: number
}
