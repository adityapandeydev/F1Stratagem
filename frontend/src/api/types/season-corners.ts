/* Generated from contracts/api/v1/season-corners.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCorners {
  circuits: CircuitProfile[]
  drivers: SeasonCornerEntry[]
  season: number
  teams: SeasonCornerEntry[]
}
export interface CircuitProfile {
  corner_kmh: number | null
  event_key: string
  layout: string
  like: string[]
  measured: boolean
  outline: OutlinePart[]
  reason: string
  round: number
  sections: {
    [k: string]: number
  }
  session: string
  share: {
    [k: string]: number
  }
}
export interface OutlinePart {
  kind: string
  points: number[][]
}
export interface SeasonCornerEntry {
  counts: {
    [k: string]: number
  }
  driver?: LapDriver | null
  gap_pct: {
    [k: string]: number | null
  }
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
