/* Generated from contracts/api/v1/season-envelope-rounds.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonEnvelopeRounds {
  columns: EnvelopeColumn[]
  rounds: EnvelopeRound[]
  season: number
}
export interface EnvelopeColumn {
  band: string
  full: number
  group: string
  unit: string
}
export interface EnvelopeRound {
  drivers: EnvelopeRoundDriver[]
  event_key: string
  measured: boolean
  reason: string | null
  round: number
  session: string
}
export interface EnvelopeRoundDriver {
  driver: LapDriver
  fade_vs_field: number | null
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
