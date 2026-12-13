/* Generated from contracts/api/v1/season-reliability.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonReliability {
  before_start: number
  count: ReliabilityCount
  makers: ReliabilityMaker[]
  parts: ReliabilityPart[]
  rank: string
  rank_since: number | null
  rounds: PointsRound[]
  season: number
  seasons: ReliabilitySeason[]
}
export interface ReliabilityCount {
  broke: number
  chassis: number
  drive: number
  engine: number
  no_cause: number
  starts: number
  systems: number
  unnamed: number
}
export interface ReliabilityMaker {
  count: ReliabilityCount
  engine: Ref
  teams: ReliabilityTeam[]
}
export interface Ref {
  id: string
  name: string
}
export interface ReliabilityTeam {
  count: ReliabilityCount
  rounds: (ReliabilityCar | null)[][]
  team: Ref
}
export interface ReliabilityCar {
  cause: string
  driver: Ref
  group: string
  laps: number
  outcome: string
  part: string
  started: boolean
}
export interface ReliabilityPart {
  before: number
  cars: number
  group: string
  part: string
}
export interface PointsRound {
  code: string
  name: string
  round: number
}
export interface ReliabilitySeason {
  count: ReliabilityCount
  season: number
}
