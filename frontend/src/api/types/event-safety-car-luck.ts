/* Generated from contracts/api/v1/event-safety-car-luck.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventSafetyCarLuck {
  event: Event
  periods: SafetyCarPeriod[]
  usual_moved2: number | null
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface SafetyCarPeriod {
  cars: SafetyCarCar[]
  from_lap: number | null
  green_loss_s: number | null
  kind: string
  left_out: SafetyCarCar[]
  measured: boolean
  neutral_loss_s: number | null
  neutral_stops: number
  reason: string
  seq: number
  to_lap: number | null
}
export interface SafetyCarCar {
  driver: LapDriver
  gap_after_s: number | null
  gap_before_s: number | null
  place_after: number | null
  place_before: number | null
  reason: string
  stops_after: number | null
  took: string | null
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
