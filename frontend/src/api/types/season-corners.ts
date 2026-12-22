/* Generated from contracts/api/v1/season-corners.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCorners {
  circuits: CircuitProfile[]
  season: number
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
