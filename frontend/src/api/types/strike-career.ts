/* Generated from contracts/api/v1/strike-career.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface StrikeCareer {
  at: StrikeStarts
  first: number
  last: number
  person: RecordPerson
  starts: number
  teams: StrikeTeam[]
  totals: StrikeCounts
}
export interface StrikeStarts {
  podiums: number[]
  points: number[]
  poles: number[]
  wins: number[]
}
export interface RecordPerson {
  id: string
  name: string
  racing: boolean
  season: number
  team: Ref | null
}
export interface Ref {
  id: string
  name: string
}
export interface StrikeTeam {
  season: number
  starts: number
  team: Ref
}
export interface StrikeCounts {
  podiums: number
  points: number
  poles: number
  wins: number
}
