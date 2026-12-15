/* Generated from contracts/api/v1/typical-career.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TypicalCareer {
  as_of_event: string
  by_age: TypicalCurve
  by_year: TypicalCurve
  session: string
}
export interface TypicalCurve {
  peak: CareerPeak
  points: TypicalPoint[]
}
export interface CareerPeak {
  at: number
  drivers: number
  hi: number
  lo: number
}
export interface TypicalPoint {
  at: number
  behind: Ranged
}
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
