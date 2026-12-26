/* Generated from contracts/api/v1/season-teammates.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonTeammates {
  as_of_event: string
  no_pair: NoPair[]
  pairs: TeammatePair[]
  season: number
}
export interface NoPair {
  constructor: Ref
  event_key: string
  round: number
  why: string
}
export interface Ref {
  id: string
  name: string
}
export interface TeammatePair {
  a: Ref
  b: Ref
  constructor: Ref
  quali: Tally2
  quali_streak: Streak | null
  race: Tally2
  race_streak: Streak | null
  races: PairRace[]
}
export interface Tally2 {
  a: number
  b: number
  undecided: number
}
export interface Streak {
  count: number
  driver: string
}
export interface PairRace {
  event_key: string
  gap_reasons: {
    [k: string]: string
  }
  gaps: PairGap[]
  quali_basis: string | null
  quali_reason: string
  quali_winner: string | null
  race_reason: string
  race_winner: string | null
  round: number
}
export interface PairGap {
  condition: string
  gap_pct: number
  gap_s: number | null
  laps_a: number | null
  laps_b: number | null
  note: string
  segment: string
  session: string
  unsure: boolean
}
