/* Generated from contracts/api/v1/event-undercuts.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventUndercuts {
  circuit: UndercutSummary
  event: Event
  pairs: UndercutPair[]
  race: UndercutSummary
  session: string
  with_penalty: number
}
export interface UndercutSummary {
  gain_s: number | null
  overcuts: number
  overcuts_worked: number
  pairs: number
  races: number
  undercuts: number
  undercuts_worked: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface UndercutPair {
  first: LapDriver
  first_compound: string | null
  first_fresh: boolean | null
  first_lap: number
  first_pit_lane_s: number | null
  gain_s: number
  gap_after_s: number
  gap_before_s: number
  kind: string
  second: LapDriver
  second_compound: string | null
  second_fresh: boolean | null
  second_lap: number
  second_pit_lane_s: number | null
  worked: boolean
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
