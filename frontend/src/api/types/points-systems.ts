/* Generated from contracts/api/v1/points-systems.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface PointsSystems {
  seasons: number[]
  systems: SystemTitles[]
}
export interface SystemTitles {
  changes: TitleChange[]
  system: PointsSystem
}
export interface TitleChange {
  champion: TitleDriver
  on_wins: boolean
  real: TitleDriver
  season: number
}
export interface TitleDriver {
  driver: Ref
  points: number
  team: Ref
}
export interface Ref {
  id: string
  name: string
}
export interface PointsSystem {
  best: number
  fastest_lap: boolean
  id: string
  label: string
  of: number
  points: number[]
}
