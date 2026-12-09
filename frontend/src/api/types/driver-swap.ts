/* Generated from contracts/api/v1/driver-swap.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverSwap {
  as_of_event: string
  brings: Trait[]
  car: TeamRef
  chain: ChainStep[]
  driver: SwapWho
  engine: string | null
  exchange: SwapExchange | null
  qualifying: SwapPace
  race: SwapPace
  replaced: Trait[]
  replacing: DriverRef
  round: number | null
  season: number
  simulation: SimulationStatus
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
export interface TeamRef {
  id: string
  name: string
}
export interface ChainStep {
  comparisons: number
  driver: DriverRef
  link: string
  season: number
  team: TeamRef | null
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface SwapWho {
  driver: DriverRef
  season: number
  team: TeamRef | null
}
export interface SwapExchange {
  driver: DriverRef
  team: TeamRef
}
export interface SwapPace {
  available: boolean
  base_pct: number | null
  delta_hi_pct: number | null
  delta_lo_pct: number | null
  delta_pct: number | null
  exchange_pct: number | null
  exchange_rank: number | null
  field: number
  grid_pct: number[]
  own: SwapOwn | null
  pace_hi_pct: number | null
  pace_lo_pct: number | null
  pace_pct: number | null
  rank: number | null
  rank_best: number | null
  rank_worst: number | null
  reason: string | null
  sd_pct: number | null
  sessions: number
  teammates: boolean
  wet_share: number | null
}
export interface SwapOwn {
  field: number
  grid_pct: number[]
  pace_pct: number
  rank: number
  se_pct: number
  season: number
  team: TeamRef
}
export interface SimulationStatus {
  available: boolean
  reason: string
}
