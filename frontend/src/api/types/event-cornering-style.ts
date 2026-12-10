/* Generated from contracts/api/v1/event-cornering-style.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventCorneringStyle {
  drivers: StyleDriver[]
  event: Event
  measured: boolean
  reason: string | null
  sections: StyleSection[]
  session: string
}
export interface StyleDriver {
  driver: LapDriver
  values: (StyleValue | null)[]
  vs_field: StyleFigure | null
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
export interface StyleValue {
  back_m: number | null
  exit: number
  min: number
}
export interface StyleFigure {
  back_m: number | null
  exit: number
  gain: number
  min: number
  sections: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface StyleSection {
  end_m: number
  field: StyleValue
  index: number
  kind: string
  start_m: number
  turns: string[]
}
