/* Generated from contracts/api/v1/season-corner-speeds.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCornerSpeeds {
  as_of: string
  drivers: CornerSpeedEntry[]
  kinds: CornerSpeedKind[]
  min_sessions: number
  min_turns: number
  season: number
  teams: CornerSpeedEntry[]
}
export interface CornerSpeedEntry {
  driver?: LapDriver | null
  kinds: {
    [k: string]: CornerSpeed | null
  }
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
export interface CornerSpeed {
  off_kmh: number
  off_pct: number
  sessions: number
  turns: number
}
export interface CornerSpeedKind {
  from_kmh: number
  kind: string
  to_kmh: number | null
}
