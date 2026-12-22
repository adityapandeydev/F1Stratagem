/* Generated from contracts/api/v1/season-points-flow.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonPointsFlow {
  as_of: Event
  flows: Flow[]
  season: number
  without: Ref[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface Flow {
  code: string
  driver: Ref
  engine: Ref
  nation: string
  points: number
  team: Ref
}
export interface Ref {
  id: string
  name: string
}
