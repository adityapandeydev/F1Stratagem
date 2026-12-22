/* Generated from contracts/api/v1/season-race-events.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonRaceEvents {
  circuits: CircuitNeutral[]
  drivers: SeasonEventsDriver[]
  neutral: NeutralTotals
  not_finished: SeasonNotFinished
  pass_leaders: PassLeaders | null
  race_passes: RacePasses | null
  races: SeasonRace[]
  records: RaceRecords
  reliability: SeasonReliability[]
  season: number
  since: number
}
export interface CircuitNeutral {
  any: number
  circuit_id: string
  drawing: string
  history: CircuitRace[]
  name: string
  races: number
  red: number
  rounds: number[]
  sc: number
  share: number
  vsc: number
}
export interface CircuitRace {
  measured: boolean
  neutral: Neutralisation[]
  round: number
  season: number
}
export interface Neutralisation {
  from_lap: number | null
  kind: string
  to_lap: number | null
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
export interface NeutralTotals {
  any: NeutralShare
  races: number
  red: NeutralShare
  sc: NeutralShare
  vsc: NeutralShare
}
export interface NeutralShare {
  races: number
  share: number
}
export interface SeasonNotFinished {
  all: number
  broke: BrokenPart[]
  car: number
  incident: number
  other: number
  starts: number
}
export interface BrokenPart {
  cars: number
  name: string
  parts: BrokenPart[]
}
export interface PassLeaders {
  hardest: SeasonEventsDriver | null
  made: SeasonEventsDriver
  made_per_race: number
  net: SeasonEventsDriver
}
export interface RacePasses {
  average: number
  fewest: SeasonRace
  most: SeasonRace
}
export interface SeasonRace {
  dnf: number
  drawing: string
  event_key: string
  passes: number
  red: number
  round: number
  sc: number
  session: string
  vsc: number
}
export interface RaceRecords {
  interrupted: SeasonRace | null
  out: SeasonRace | null
}
export interface SeasonReliability {
  all: number
  car: number
  finished: number
  incident: number
  other: number
  starts: number
  team: TeamRef
}
