/* Generated from contracts/api/v1/season-races.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonRaces {
  races: RaceSummary[]
  season: number
}
export interface RaceSummary {
  analysis_from: string | null
  drawing: string | null
  event: SeasonEvent
  fastest_lap: Achiever | null
  podium: PodiumPlace[]
  pole: Achiever | null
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
export interface Achiever {
  constructor: Ref
  driver: Driver
  time: string | null
}
export interface Driver {
  code: string | null
  family_name: string
  given_name: string
  id: string
  nationality: string | null
  number: string | null
}
export interface PodiumPlace {
  constructor: Ref
  driver: Driver
  position: number
}
