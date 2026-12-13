/* Generated from contracts/api/v1/event-pit-stops.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventPitStops {
  event: Event
  medians: PitMedian[]
  session: string
  stops: PitStop[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface PitMedian {
  condition: string
  loss_s: number | null
  pit_lane_s: number | null
  stops: number
}
export interface PitStop {
  compound_from: string | null
  compound_to: string | null
  condition: string
  driver: LapDriver
  fresh_tyre: boolean | null
  lap: number
  long: boolean
  loss_s: number | null
  note: string
  penalty: boolean
  pit_lane_s: number | null
  stop: number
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
