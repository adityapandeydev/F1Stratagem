/* Generated from contracts/api/v1/garage-side.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface GarageSide {
  circuit: GarageCircuit | null
  code: string | null
  current_season: number
  drivers: Ref[]
  family_name: string | null
  given_name: string | null
  id: string
  name: string
  number: string | null
  podiums: number
  points: number | null
  poles: number
  position: number | null
  season: number
  starts: number
  team: Ref | null
  titles: number
  weekends: GarageWeekend[]
  wins: number
  years: GarageYear[]
}
export interface GarageCircuit {
  id: string
  podiums: number
  races: number
  visits: GarageWeekend[]
  wins: number
}
export interface GarageWeekend {
  code: string
  event_key: string
  outcome: string
  place: number | null
  points: number
  race: string
  round: number
  season: number
}
export interface Ref {
  id: string
  name: string
}
export interface GarageYear {
  champion: boolean
  season: number
  wins: number
}
