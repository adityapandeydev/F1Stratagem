/* Generated from contracts/api/v1/seasons.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Seasons {
  seasons: SeasonSummary[]
}
export interface SeasonSummary {
  constructors_champion: Ref | null
  constructors_leader: Ref | null
  constructors_points: number | null
  drivers_champion: Ref | null
  drivers_leader: Leader | null
  drivers_points: number | null
  has_notes: boolean
  rounds: number
  season: number
  sprints: number
}
export interface Ref {
  id: string
  name: string
}
export interface Leader {
  constructor: Ref
  id: string
  name: string
}
