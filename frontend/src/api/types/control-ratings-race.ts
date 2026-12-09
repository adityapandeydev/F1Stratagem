/* Generated from contracts/api/v1/control-ratings-race.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface ControlRatingsRace {
  drivers: ControlDrive[]
  race: ControlRaceRow
  season: number
}
export interface ControlDrive {
  categories: RatingCategory[]
  computed: ControlComputed
  driver: DriverRef
  overall: number | null
  overrides: RatingOverride[]
  rated: boolean
  status: string
  team: TeamRef
}
export interface RatingCategory {
  basis: string
  detail: string
  key: string
  score: number | null
  weight: number
}
export interface ControlComputed {
  categories: {
    [k: string]: number | null
  }
  overall: number | null
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface RatingOverride {
  category: string
  note: string
  score: number
  updated_at: string
}
export interface TeamRef {
  id: string
  name: string
}
export interface ControlRaceRow {
  approval_note: string
  approved_at: string | null
  date: string
  event_key: string
  name: string
  not_rated: number
  overrides: number
  published: boolean
  rated: number
  round: number
}
