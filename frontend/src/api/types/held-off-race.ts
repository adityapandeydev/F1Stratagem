/* Generated from contracts/api/v1/held-off-race.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface HeldOffRace {
  drivers: HeldOffDriver[]
  event: Event
  laps: number
  neutral: Neutralisation[]
}
export interface HeldOffDriver {
  by: HeldOffBy[]
  code: string
  driver: DriverRef
  excluded: boolean
  finish: number | null
  held: number
  laps: number
  last: number
  likely: number
  lost: number
  lost_to: HeldOffPass[]
  out: boolean
  runs: HeldOffRun[]
  slowed: number | null
  step: number
  team: TeamRef
}
export interface HeldOffBy {
  driver: string
  laps: number
  teammate: boolean
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface HeldOffPass {
  driver: string
  lap: number
  place: number
}
export interface HeldOffRun {
  driver: string
  from: number
  teammate: boolean
  to: number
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
