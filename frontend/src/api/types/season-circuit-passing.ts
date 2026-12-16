/* Generated from contracts/api/v1/season-circuit-passing.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCircuitPassing {
  as_of: string | null
  changes: PassingChange[]
  circuit_share: number | null
  circuits: PassingCircuit[]
  fall: PassingCircuit | null
  min_races: number
  race: PassingAgainst | null
  rise: PassingCircuit | null
  season: number
}
export interface PassingChange {
  before: number
  circuits: number
  fewer: number
  more: number
  now: number
  record: string
  same: number
  season: number
  step: number
}
export interface PassingCircuit {
  before: number | null
  before_races: number
  change: number | null
  code: string
  drawing: string
  event: Event
  group: string
  last_season: number | null
  passes: number
  place: string
  races: PassingRace[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface PassingRace {
  drops: PassingDrop[]
  event_key: string
  layout_id: string
  passes: number
  placed: number | null
  reason: string | null
  round: number
  season: number
  turns: PassPlaceTurn[]
  wet: boolean
}
export interface PassingDrop {
  at_turn: number
  driver: string
  lap: number
  passes: number
  turn: string | null
}
export interface PassPlaceTurn {
  passes: number
  turn: string
}
export interface PassingAgainst {
  above: number
  average: number
  event_key: string
  fewer: number
  more: number
  passes: number
  place: number
  races: number
  tied: boolean
}
