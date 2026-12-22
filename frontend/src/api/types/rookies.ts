/* Generated from contracts/api/v1/rookies.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Rookies {
  against: string
  as_of_event: string
  from: number
  lap_s: number
  late: LateStarter[]
  rookies: Rookie[]
  session: string
  stages: RookieStages[]
  to: number
  typical: RookiePoint[]
}
export interface LateStarter {
  driver: DriverRef
  season: number
  starts_before: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface Rookie {
  driver: DriverRef
  figure: RookieFigure | null
  gaps: RookieGap[]
  last: number
  season: number
  starts: number
  starts_before: number
  surname: string
  team: TeamRef
}
export interface RookieFigure {
  change_range: number | null
  clear: string
  counted: number
  first: number | null
  line: number[]
  line_from: number
  pct: number
  range: number
  rest: number | null
}
export interface RookieGap {
  event_key: string
  left_out: string
  number: number
  pct: number
  race: string
  teammate_pct: number
  teammates: string[]
}
export interface TeamRef {
  id: string
  name: string
}
export interface RookieStages {
  change: Ranged
  first: number
  last: number
  middle: number
  rookies: number
  session: string
}
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
export interface RookiePoint {
  hi: number
  lo: number
  number: number
  pct: number
  rookies: number
}
