/* Generated from contracts/api/v1/season-dominant-car.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonDominantCar {
  car: TeamRef
  cars: DominantTrace[]
  facts: DominantFacts
  races: DominantRace[]
  season: number
  session: string
  sessions: string[]
}
export interface TeamRef {
  id: string
  name: string
}
export interface DominantTrace {
  behind: (number | null)[]
  gain: number | null
  line: (number | null)[]
  team: TeamRef
}
export interface DominantFacts {
  alone: DominantWeekend | null
  beaten: DominantWeekend | null
  best: number
  climb: DominantClimb | null
  measured: number
}
export interface DominantWeekend {
  by: TeamRef
  event_key: string
  name: string
  x: number
}
export interface DominantClimb {
  jump: number
  jump_at: string
  team: TeamRef
  x: number
}
export interface DominantRace {
  best: TeamRef | null
  clear: number | null
  event_key: string
  name: string
  round: number
}
