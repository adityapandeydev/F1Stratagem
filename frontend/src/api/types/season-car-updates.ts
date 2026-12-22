/* Generated from contracts/api/v1/season-car-updates.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCarUpdates {
  season: number
  teams: TeamUpdates[]
}
export interface TeamUpdates {
  packages: UpdatePackage[]
  parts: TeamPart[]
  rounds: TeamUpdateRound[]
  team: TeamRef
}
export interface UpdatePackage {
  event_key: string
  performance: number
  quali_change_pct: number | null
  race_change_pct: number | null
  round: number
}
export interface TeamPart {
  circuit: number
  other: number
  part: string
  performance: number
  reliability: number
}
export interface TeamUpdateRound {
  circuit: number
  declared: boolean
  event_key: string
  other: number
  performance: number
  quali_gap_pct: number | null
  race_gap_pct: number | null
  reliability: number
  round: number
}
export interface TeamRef {
  id: string
  name: string
}
