/* Generated from contracts/api/v1/season-points-systems.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonPointsSystems {
  excluded: Ref[]
  finished: boolean
  half_points: boolean
  rounds: PointsRound[]
  season: number
  shared_cars: boolean
  systems: PointsTable[]
}
export interface Ref {
  id: string
  name: string
}
export interface PointsRound {
  code: string
  name: string
  round: number
}
export interface PointsTable {
  counting: string
  entries: PointsEntry[]
  gaps: number[]
  own: boolean
  rival: string
  system: PointsSystem
}
export interface PointsEntry {
  driver: Ref
  family: string
  gross: number
  official: number | null
  points: number
  position: number | null
  seconds: number
  team: Ref
  wins: number
}
export interface PointsSystem {
  best: number
  fastest_lap: boolean
  id: string
  label: string
  of: number
  points: number[]
}
