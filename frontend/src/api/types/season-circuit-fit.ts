/* Generated from contracts/api/v1/season-circuit-fit.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonCircuitFit {
  as_of: string | null
  cars: FitEntry[]
  circuits: FitCircuit[]
  clear_s: number
  drivers: FitEntry[]
  kind_s: {
    [k: string]: number
  }
  mean_share: {
    [k: string]: number
  }
  min_sessions: number
  season: number
  sessions: number
}
export interface FitEntry {
  driver: LapDriver | null
  rounds: FitRound[]
  sessions: number
  spread_s: number | null
  strengths: {
    [k: string]: FitStrength | null
  }
  team: TeamRef
  verdict: string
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
export interface FitRound {
  event_key: string
  fit_s: number | null
  qualifying_s: number | null
  race_s: number | null
}
export interface FitStrength {
  hi80_pct: number | null
  lo80_pct: number | null
  own_pct: number
  rank: number
  sessions: number
  vs_field_pct: number
}
export interface FitCircuit {
  code: string
  drawing: string
  event: Event
  measured: boolean
  place: string
  reason: string
  share: {
    [k: string]: number
  }
  type: string
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
