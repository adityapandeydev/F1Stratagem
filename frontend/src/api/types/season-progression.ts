/* Generated from contracts/api/v1/season-progression.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonProgression {
  as_of: Event
  latest_event_key: string
  rounds: ProgressionRound[]
  season: number
  to_come: ComingRace[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface ProgressionRound {
  constructors: Standing[]
  drivers: Standing[]
  engines: GroupStanding[]
  event: SeasonEvent
  results: ResultRow[]
  sprint_results: ResultRow[]
  title_constructors: TitleRace | null
  title_drivers: TitleRace | null
}
export interface Standing {
  gross_points: number
  id: string
  name: string
  points: number
  position: number | null
  position_text: string
  wins: number
}
export interface GroupStanding {
  id: string
  members: GroupMember[]
  name: string
  points: number
  position: number
  wins: number
}
export interface GroupMember {
  id: string
  name: string
  points: number
}
export interface SeasonEvent {
  circuit_code: string
  circuit_id: string
  country_code: string
  date: string
  event_key: string
  has_qualifying: boolean
  has_sprint: boolean
  name: string
  round: number
  season: number
  winners: EventWinner[]
}
export interface EventWinner {
  constructor: Ref
  driver: Ref
}
export interface Ref {
  id: string
  name: string
}
export interface ResultRow {
  constructor: Ref
  driver: Driver
  fastest_lap: FastestLap | null
  grid: number | null
  laps: number | null
  points: number | null
  position: number | null
  position_text: string
  status: string | null
  time: string | null
  time_ms: number | null
}
export interface Driver {
  code: string | null
  family_name: string
  given_name: string
  id: string
  nationality: string | null
  number: string | null
}
export interface FastestLap {
  lap: number | null
  rank: number | null
  time: string | null
}
export interface TitleRace {
  can_win: TitleChance[]
  points: number
  races: number
  sprints: number
}
export interface TitleChance {
  id: string
  most: number
}
export interface ComingRace {
  code: string
  name: string
  round: number
  sprint: boolean
}
