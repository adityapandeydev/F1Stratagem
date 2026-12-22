/* Generated from contracts/api/v1/event-traffic.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventTraffic {
  drivers: TrafficDriver[]
  event: Event
  session: string
}
export interface TrafficDriver {
  clear_laps: number
  close_laps: number
  consistency_allowed_s: number | null
  consistency_laps: number
  consistency_note: string
  consistency_sd_s: number | null
  driver: LapDriver
  lost_close_s: number | null
  lost_far_s: number | null
  lost_s: number | null
  measured_laps: number
  note: string
  racing_laps: number
  steady_laps: SteadyLap[]
  traffic_laps: number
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
export interface SteadyLap {
  lap: number
  off_s: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
