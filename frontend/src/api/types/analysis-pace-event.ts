/* Generated from contracts/api/v1/analysis-pace-event.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface AnalysisPaceEvent {
  card: Card
  event: Event
  measure: MeasureRef
  reasons: Reason[]
  rows: PaceRow[]
}
export interface Card {
  created_at: string
  current: boolean
  key: string
  latest_version: number
  revises_version: number | null
  status: string
  version: number
  withdrawn: boolean
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface MeasureRef {
  key: string
  title: string
}
export interface Reason {
  code: string
  details: {
    [k: string]: string
  }[]
  input: string
  session: string
  state: string
  team: TeamRef | null
  text: string[]
}
export interface TeamRef {
  id: string
  name: string
}
export interface PaceRow {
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
