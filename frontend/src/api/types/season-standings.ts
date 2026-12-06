/* Generated from contracts/api/v1/season-standings.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonStandings {
  as_of: Event
  championship: string
  latest_event_key: string
  season: number
  standings: Standing[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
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
