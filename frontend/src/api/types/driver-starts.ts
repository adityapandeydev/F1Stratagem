/* Generated from contracts/api/v1/driver-starts.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverStarts {
  as_of_event: string
  driver: Ref
  starts: DriverStart[]
}
export interface Ref {
  id: string
  name: string
}
export interface DriverStart {
  event_key: string
  grid: number | null
  laps: number
  outcome: string
  position: number | null
  race: string
  round: number
  season: number
  status: string
  team: Ref
}
