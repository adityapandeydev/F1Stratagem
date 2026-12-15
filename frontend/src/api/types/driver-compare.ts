/* Generated from contracts/api/v1/driver-compare.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverCompare {
  a: SwapWho
  a_record: CompareRecord
  a_traits: Trait[]
  as_of_event: string
  b: SwapWho
  b_record: CompareRecord
  b_traits: Trait[]
  chain: ChainStep[]
  qualifying: CompareGap
  qualifying_route: CompareRoute
  race: CompareGap
  race_route: CompareRoute
}
export interface SwapWho {
  driver: DriverRef
  season: number
  team: TeamRef | null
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
export interface CompareRecord {
  career: CompareWins
  place: number | null
  place_text: string | null
  season: CompareWins
}
export interface CompareWins {
  fastest_laps: Count
  podiums: Count
  poles: Count
  retirements: Count
  starts: number
  titles: number
  wins: Count
}
export interface Count {
  n: number
  of: number
  share: number | null
}
export interface Trait {
  basis: string
  better: string
  key: string
  label: string
  of: number
  rank: number | null
  reason: string | null
  sd: number | null
  sessions: number
  unit: string
  value: number | null
}
export interface ChainStep {
  comparisons: number
  driver: DriverRef
  link: string
  season: number
  team: TeamRef | null
}
export interface CompareGap {
  available: boolean
  gap_pct: number | null
  gap_s: number | null
  hi_pct: number | null
  lap_s: number
  lo_pct: number | null
  reason: string | null
  teammates: boolean
}
export interface CompareRoute {
  legs: RouteLeg[]
  points: RoutePoint[]
}
export interface RouteLeg {
  comparisons: number
  gap_pct: number
  team: TeamRef | null
  teammates: boolean
}
export interface RoutePoint {
  driver: DriverRef
  season: number
  skill_pct: number
}
