/* Generated from contracts/api/v1/fastest-drivers.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface FastestDrivers {
  as_of_event: string
  best3: FastestDriver[]
  career: FastestDriver[]
  first_season: number
  session: string
  spread: EraStep[]
}
export interface FastestDriver {
  comparisons: number
  driver: DriverRef
  first: number
  last: number
  last_season: number
  last_team: TeamRef
  mates: DriverRef[]
  rank: number
  rank_hi: number
  rank_lo: number
  steps: number
  steps_hi: number
  steps_lo: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface TeamRef {
  id: string
  name: string
}
export interface EraStep {
  metres: number
  season: number
  step: Ranged
}
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
