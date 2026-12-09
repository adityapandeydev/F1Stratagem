/* Generated from contracts/api/v1/driver-compare.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverCompare {
  a: SwapWho
  a_traits: Trait[]
  as_of_event: string
  b: SwapWho
  b_traits: Trait[]
  chain: ChainStep[]
  qualifying: CompareGap
  race: CompareGap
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
  hi_pct: number | null
  lo_pct: number | null
  reason: string | null
  teammates: boolean
}
