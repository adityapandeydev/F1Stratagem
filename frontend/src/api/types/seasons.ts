/* Generated from contracts/api/v1/seasons.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Seasons {
  seasons: SeasonSummary[]
}
export interface SeasonSummary {
  constructors_champion: Ref | null
  drivers_champion: Ref | null
  has_notes: boolean
  rounds: number
  season: number
  sprints: number
}
export interface Ref {
  id: string
  name: string
}
