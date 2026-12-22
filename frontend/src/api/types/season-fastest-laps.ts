/* Generated from contracts/api/v1/season-fastest-laps.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonFastestLaps {
  drivers: FastestTally
  races: FastestRace[]
  season: number
  session: string
  teams: FastestTally
}
export interface FastestTally {
  all_four: number
  closest: ClosestRace | null
  laps: number
  most_sectors: number
  rows: FastestCount[]
  sectors: number
}
export interface ClosestRace {
  event_key: string
  first: LapDriver
  gap_s: number
  next: LapDriver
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
export interface FastestCount {
  driver: Teammate | null
  lap: number
  name: string
  s1: number
  s2: number
  s3: number
  sectors: number
  team: TeamRef
  trap: number
}
export interface Teammate {
  driver: LapDriver
  place: number
}
export interface FastestRace {
  disqualified: LapDriver | null
  drawing: string
  event: Event
  lap: PartOwner
  next_driver: NextBest | null
  next_team: NextBest | null
  s1: PartOwner
  s2: PartOwner
  s3: PartOwner
  trap: PartOwner
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface PartOwner {
  drivers: Teammate[]
  value: number | null
}
export interface NextBest {
  driver: LapDriver
  gap_s: number
}
