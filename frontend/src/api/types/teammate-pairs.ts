/* Generated from contracts/api/v1/teammate-pairs.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TeammatePairs {
  as_of_event: string
  lap_s: number
  pairs: TeammatePair[]
  session: string
}
export interface TeammatePair {
  a: DriverRef
  ahead: number
  b: DriverRef
  closest_rank: number
  first: number
  gap: Ranged
  last: number
  main_season: number
  one_sided_rank: number
  sessions: number
  team: TeamRef
  teams: TeamRef[]
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
export interface TeamRef {
  id: string
  name: string
}
