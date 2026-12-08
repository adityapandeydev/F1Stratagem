/* Generated from contracts/api/v1/event-top-speeds.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventTopSpeeds {
  drivers: TopSpeedDriver[]
  event: Event
  session: string
}
export interface TopSpeedDriver {
  best: number
  best_free: number | null
  driver: LapDriver
  followed: number
  laps: number
  median: number
  speeds: TopSpeedLap[]
  top_gear: number | null
  top_rpm: number | null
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
export interface TopSpeedLap {
  followed: boolean
  lap: number
  speed: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
