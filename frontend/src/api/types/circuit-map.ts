/* Generated from contracts/api/v1/circuit-map.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CircuitMap {
  circuit_id: string
  corner_fit_m: number
  corners: Corner[]
  corners_source: string
  heights_m: number[] | null
  kind: string
  layout_id: string
  length_m: number
  match: string
  pit: number[][] | null
  pit_source: string
  points: number[][]
  rotation: number
  source_event: string
  source_kind: string
  source_session: string
  zones: Zone[]
}
export interface Corner {
  distance_m: number
  letter: string
  number: number
  x: number
  y: number
}
export interface Zone {
  end_m: number
  kind: string
  source: string
  start_m: number
  zone: string
}
