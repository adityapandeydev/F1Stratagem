/* Generated from contracts/api/v1/analysis-pace-season-events.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface AnalysisPaceSeasonEvents {
  events: PaceSeasonEvent[]
  measure: MeasureRef
  season: number
}
export interface PaceSeasonEvent {
  event: Event
  rows: PaceSeasonEventRow[]
  status: string
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface PaceSeasonEventRow {
  basis: string
  counted: boolean
  drivers: DriverRef[]
  flags: string[]
  gap_pct: number | null
  gap_s: number | null
  hi80_pct: number | null
  input: string
  interval_reference: string
  lo80_pct: number | null
  own_pct: number | null
  own_s: number | null
  p_quickest: number | null
  rank_hi80: number | null
  rank_lo80: number | null
  strongly_linked: boolean | null
  team: TeamRef
  w_qualifying: number | null
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface TeamRef {
  id: string
  name: string
}
export interface MeasureRef {
  key: string
  title: string
}
