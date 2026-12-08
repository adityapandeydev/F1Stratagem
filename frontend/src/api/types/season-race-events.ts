/* Generated from contracts/api/v1/season-race-events.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonRaceEvents {
  circuits: CircuitNeutral[]
  drivers: SeasonEventsDriver[]
  races: SeasonRace[]
  reliability: SeasonReliability[]
  season: number
}
export interface CircuitNeutral {
  any: number
  circuit_id: string
  name: string
  races: number
  red: number
  sc: number
  vsc: number
}
export interface SeasonEventsDriver {
  dnf: number
  driver: LapDriver
  passes_lost: number
  passes_made: number
  races: number
  start_gained: number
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
export interface SeasonRace {
  dnf: number
  event_key: string
  passes: number
  red: number
  round: number
  sc: number
  session: string
  vsc: number
}
export interface SeasonReliability {
  car: number
  incident: number
  other: number
  starts: number
  team: TeamRef
}
