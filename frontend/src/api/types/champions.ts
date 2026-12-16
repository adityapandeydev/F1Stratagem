/* Generated from contracts/api/v1/champions.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Champions {
  as_of_event: string
  basis: string
  champions: ChampionPerson[]
  field: ChampionField[]
  first_season: number
  odds: TitleOddsAll
  session: string
  title_cars: TitleCarSummary
  titles: ChampionTitle[]
  unmeasured: ChampionUnmeasured[]
}
export interface ChampionPerson {
  driver: DriverRef
  first: number
  last: number
  last_team: TeamRef
  titles: number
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
export interface ChampionField {
  conditions: string
  events: number
  last: Ranged
  middle: Ranged
  season: number
  second: Ranged | null
  teams: number
  third: Ranged | null
  weak: boolean
}
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
export interface TitleOddsAll {
  favourite_right: number
  first_season: number
  measured: number
  titles: TitleOdds[]
}
export interface TitleOdds {
  car: number | null
  driver: DriverRef
  season: number
  seat: number | null
  team: TeamRef
  why: string | null
}
export interface TitleCarSummary {
  biggest: ChampionTitle | null
  fastest: number
  further: number
  second: number
  titles: number
  unranked: number
}
export interface ChampionTitle {
  car: ChampionCar | null
  car_why: string | null
  diff: Ranged | null
  driver: DriverRef
  margin_points: number
  margin_share: number | null
  relation: string
  runner: DriverRef
  runner_team: TeamRef
  season: number
}
export interface ChampionCar {
  events: number
  gap: Ranged
  next_team: string | null
  of: number | null
  p_fastest: number | null
  rank: number | null
  rank_hi: number | null
  rank_lo: number | null
  regular: boolean
  team: TeamRef
  vs_next: Ranged | null
  weak: boolean
}
export interface ChampionUnmeasured {
  season: number
  why: string
}
