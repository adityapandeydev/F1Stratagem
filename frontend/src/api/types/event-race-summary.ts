/* Generated from contracts/api/v1/event-race-summary.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventRaceSummary {
  event: Event
  fastest: SummaryLine[]
  finished: number
  laps: number | null
  led: SummaryLine[]
  moved: SummaryLine[]
  out: RaceEventDriver[]
  passers: SummaryLine[]
  passes: number
  penalties: SummaryPenalty[]
  pit_lane: SummaryLine[]
  podium: RaceEventDriver[]
  pole: SummaryPole | null
  red: number
  sc: number
  session: string
  start: StartGain[]
  starters: number
  stints: SummaryLine[]
  stops: number
  vsc: number
  warnings: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface SummaryLine {
  compound: string | null
  driver: LapDriver
  lap: number | null
  place: number | null
  value: number | null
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
export interface RaceEventDriver {
  cause: string | null
  cause_group: string | null
  driver: LapDriver
  finish: number | null
  grid: number | null
  lap1: number | null
  laps: number | null
  passes_lost: number
  passes_made: number
  pit_lane_start: boolean
  position_text: string | null
}
export interface SummaryPenalty {
  driver: LapDriver
  kind: string
  lap: number | null
  places: number | null
  reason: string
  seconds: number | null
}
export interface SummaryPole {
  kind: string
  lines: SummaryLine[]
}
export interface StartGain {
  driver: LapDriver
  gained: number
  grid: number | null
  lap1: number
  pit_lane: boolean
}
