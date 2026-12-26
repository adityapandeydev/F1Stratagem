/* Generated from contracts/api/v1/season-driver-pace.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonDriverPace {
  as_of_event: string
  drivers: DriverPace[]
  season: number
}
export interface DriverPace {
  driver: Ref
  qualifying: PacePoint[]
  race: PacePoint[]
  team: Ref
}
export interface Ref {
  id: string
  name: string
}
export interface PacePoint {
  event_key: string
  gap_pct: number
  gap_s: number | null
  round: number
  team_id: string
  unsure: boolean
}
