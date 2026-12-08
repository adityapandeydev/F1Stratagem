/* Generated from contracts/api/v1/season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Season {
  championships: Championship[]
  events: SeasonEvent[]
  season: number
}
export interface Championship {
  champion: Ref | null
  championship: string
  differences: Difference[]
  note: string | null
  penalties: Penalty[]
  rules: string
  sources: string[]
}
export interface Ref {
  id: string
  name: string
}
export interface Difference {
  id: string
  ours: number
  results_source: number
}
export interface Penalty {
  action: string
  championship: string
  from_round: number
  id: string
  note: string
  points: number
  points_removed: boolean
  sources: string[]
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
