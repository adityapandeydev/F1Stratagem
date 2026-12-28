/* Generated from contracts/api/v1/dominant-cars.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DominantCars {
  as_of_event: string
  constructors: number
  constructors_of: number
  reigns: DominantReign[]
  seasons: DominantSeason[]
  titles: number
}
export interface DominantReign {
  car: TeamRef
  from: number
  to: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface DominantSeason {
  alike_share: number
  as_driven: boolean
  breakdowns: number
  car: TeamRef
  cars: DominantCar[]
  champion: DriverRef
  champion_team: TeamRef
  constructors: TeamRef | null
  lead: DominantLead
  middle: DominantLead
  middle_place: number
  p_best: number
  place: number
  qualifying: DominantSession | null
  race: DominantSession | null
  races: number
  season: number
  second: TeamRef
  starts: number
  title: boolean
  win_share: number
  wins: number
}
export interface DominantCar {
  behind: number
  team: TeamRef
  wins: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface DominantLead {
  hi: number
  lo: number
  x: number
}
export interface DominantSession {
  pct: number
  x: number
}
