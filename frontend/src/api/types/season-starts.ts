/* Generated from contracts/api/v1/season-starts.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonStarts {
  drivers: StartEntry[]
  left_out: StartsLeftOut[]
  needed: number
  races: number
  season: number
  teams: StartEntry[]
  unmeasured: UnmeasuredStart[]
}
export interface StartEntry {
  driver: LapDriver | null
  gained: number | null
  hi80_s: number | null
  launch_s: number
  lo80_s: number | null
  starts: number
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
export interface StartsLeftOut {
  driver: LapDriver
  starts: number
}
export interface UnmeasuredStart {
  event_key: string
  reason: string
  round: number
}
