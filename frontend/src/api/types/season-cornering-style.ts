/* Generated from contracts/api/v1/season-cornering-style.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCorneringStyle {
  drivers: SeasonStyleDriver[]
  season: number
}
export interface SeasonStyleDriver {
  driver: LapDriver
  each: StyleSessionFigure[]
  sessions: number
  vs_field: StyleFigure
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
export interface StyleSessionFigure {
  back_m: number | null
  event_key: string
  exit: number
  gain: number
  min: number
  round: number
  sections: number
  session: string
}
export interface StyleFigure {
  back_m: number | null
  exit: number
  gain: number
  min: number
  sections: number
}
