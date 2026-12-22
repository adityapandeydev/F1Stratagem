/* Generated from contracts/api/v1/season-envelope.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonEnvelope {
  columns: EnvelopeColumn[]
  drivers: SeasonEnvelopeEntry[]
  season: number
  teams: SeasonEnvelopeEntry[]
}
export interface EnvelopeColumn {
  band: string
  full: number
  group: string
  unit: string
}
export interface SeasonEnvelopeEntry {
  driver?: LapDriver | null
  fade_vs_field: number | null
  sessions: number
  team: TeamRef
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
