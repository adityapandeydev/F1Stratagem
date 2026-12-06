/* Generated from contracts/api/v1/event-lap-sessions.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventLapSessions {
  event: Event
  sessions: LapSession[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface LapSession {
  drivers: number
  laps: number
  session: string
}
