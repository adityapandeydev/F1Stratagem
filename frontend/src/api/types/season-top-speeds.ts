/* Generated from contracts/api/v1/season-top-speeds.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonTopSpeeds {
  drivers: SeasonTopSpeed[]
  season: number
  teams: SeasonTopSpeed[]
}
export interface SeasonTopSpeed {
  best: number
  delta_kmh: number
  driver?: LapDriver | null
  sessions: number
  team: TeamRef
}
export interface LapDriver {
  code: string
  id: string
  number: string
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
