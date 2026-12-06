/* Generated from contracts/api/v1/event.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  next: string | null
  previous: string | null
  round: number
  season: number
  sessions: string[]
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
