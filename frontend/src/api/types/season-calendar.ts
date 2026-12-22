/* Generated from contracts/api/v1/season-calendar.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCalendar {
  checked_at: string | null
  planned: number
  rounds: number
  season: number
  weekends: Weekend[]
}
export interface Weekend {
  circuit: Circuit
  date: string
  event_key: string | null
  name: string
  origin: string
  planned_round: number | null
  round: number | null
  sessions: Session[]
  status: string
}
export interface Circuit {
  bacinger_id: string | null
  code: string
  country: string
  country_code: string
  drawing: string | null
  id: string
  latitude: number | null
  locality: string
  longitude: number | null
  name: string
  timezone: string | null
}
export interface Session {
  name: string
  start_utc: string
}
