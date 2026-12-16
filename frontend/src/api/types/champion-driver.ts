/* Generated from contracts/api/v1/champion-driver.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface ChampionDriver {
  as_of_event: string
  basis: string
  driver: DriverRef
  last_team: TeamRef
  odds: DriverTitleOdds | null
  seasons: ChampionSeason[]
  session: string
  spans: ChampionSpan[]
  titles: ChampionTitle[]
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
export interface DriverTitleOdds {
  car: number
  car_share: number | null
  measured: number
  seat: number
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
export interface ChampionSeason {
  car: ChampionCar | null
  car_why: string | null
  champion: boolean
  place: number | null
  points: number | null
  season: number
  starts: number
  team: TeamRef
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
export interface Ranged {
  hi: number
  lo: number
  pct: number
}
export interface ChampionSpan {
  avg_gap_pct: number | null
  back_wins: Count
  best50: Best50 | null
  fastest_car: Count
  fastest_laps: Count
  field_middle_pct: number | null
  field_third_pct: number | null
  first: number | null
  front_row_wins: Count
  front_rows: Count
  last: number | null
  podiums: Count
  pole_wins: Count
  poles: Count
  retirements: Count
  seasons: number
  second_wins: Count
  span: string
  starts: number
  team_titles: number
  teams: string[]
  titles: number
  vs_next_other_pct: number | null
  vs_next_titles_pct: number | null
  wins: Count
}
export interface Count {
  n: number
  of: number
  share: number | null
}
export interface Best50 {
  podiums: number
  poles: number
  starts: RunStart[]
  wins: number
}
export interface RunStart {
  event_key: string
  finish: string
  on_pole: boolean
  race: string
  result: string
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
