/* Generated from contracts/api/v1/event-race-events.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventRaceEvents {
  drivers: RaceEventDriver[]
  event: Event
  laps: number | null
  neutral: Neutralisation[]
  passes: RacePass[]
  places: PassPlaces | null
  plans: RacePlans
  session: string
  starters: number
  tally: PassTally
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
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface Neutralisation {
  from_lap: number | null
  kind: string
  to_lap: number | null
}
export interface RacePass {
  lap: number
  passed: string
  passer: string
  position: number
  turn: string | null
}
export interface PassPlaces {
  layout: PassPlacesLayout
  layout_id: string
  passes: number
  placed: number
  reason: string | null
  turns: PassPlaceTurn[]
}
export interface PassPlacesLayout {
  first_season: number
  passes: number
  placed: number
  races: number
  turns: PassPlaceTurn[]
}
export interface PassPlaceTurn {
  passes: number
  turn: string
}
export interface RacePlans {
  cars: number
  enough: number
  gained: number | null
  plans: RacePlan[]
  winner: number | null
}
export interface RacePlan {
  best: number | null
  cars: PlanCar[]
  finished: number
  gained: number | null
  stints: PlanStint[]
  stops: number
}
export interface PlanCar {
  driver: LapDriver
  gained: number | null
  laps: number[]
  out: boolean
  place: number | null
}
export interface PlanStint {
  compound: string | null
  laps: number
}
export interface PassTally {
  busiest: PassSpan | null
  lead: number[]
  points: number
  points_places: number
  quiet: PassSpan | null
  window: number
}
export interface PassSpan {
  from_lap: number
  passes: number
  to_lap: number
}
