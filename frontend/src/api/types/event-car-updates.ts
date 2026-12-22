/* Generated from contracts/api/v1/event-car-updates.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventCarUpdates {
  event: Event
  teams: EventTeamUpdates[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface EventTeamUpdates {
  document_url: string
  team: TeamRef
  updates: CarUpdate[]
}
export interface TeamRef {
  id: string
  name: string
}
export interface CarUpdate {
  component: string
  description: string
  geometric_difference: string
  item: number
  part: string
  reason: string
  reason_group: string
}
