/* Generated from contracts/api/v1/event-envelope.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventEnvelope {
  columns: EnvelopeColumn[]
  demand: (number | null)[]
  drivers: EnvelopeDriver[]
  event: Event
  measured: boolean
  reason: string | null
  session: string
}
export interface EnvelopeColumn {
  band: string
  full: number
  group: string
  unit: string
}
export interface EnvelopeDriver {
  driver: LapDriver
  fade: number | null
  fade_vs_field: number | null
  laps_used: number
  vs_field: (number | null)[]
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
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
