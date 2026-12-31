/* Generated from contracts/api/v1/rewatch.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Rewatch {
  as_of_event: string
  from: number
  races: RewatchRace[]
}
export interface RewatchRace {
  ahead_line: number[]
  changes: RewatchCount
  climb: RewatchCount
  comeback: RewatchScore | null
  event_key: string
  kind: string
  laps: number
  layout: string | null
  lowest: RewatchFigure
  masterclass: RewatchScore | null
  name: string
  open: RewatchOpen
  open_line: number[]
  pace: RewatchPace | null
  passes: RewatchCount | null
  place: number
  rain: boolean
  result: RewatchResult
  round: number
  season: number
  slowed: RewatchCount
  thriller: RewatchScore
}
export interface RewatchCount {
  count: number
  part: number
}
export interface RewatchScore {
  place: number
  score: number
}
export interface RewatchFigure {
  part: number
  value: number
}
export interface RewatchOpen {
  laps: number
  last: number
  part: number
}
export interface RewatchPace {
  ahead: RewatchFigure
  compared: number
  late: RewatchFigure | null
  quickest: number
  quickest_part: number
  teammate: RewatchFigure | null
}
export interface RewatchResult {
  climber: RewatchClimb | null
  margin: string
  winner: ChanceDriver
}
export interface RewatchClimb {
  driver: DriverRef
  fallen: number
  finish: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface ChanceDriver {
  code: string
  driver: DriverRef
  step: number
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
