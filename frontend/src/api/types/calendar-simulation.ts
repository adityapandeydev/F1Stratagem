/* Generated from contracts/api/v1/calendar-simulation.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarSimulation {
  as_of_event: string
  real_races: number
  season: number
  seasons: number
  years: SimulatedYear[]
}
export interface SimulatedYear {
  drivers: SimulatedDriver[]
  missing: UserRace[]
  races: SimulatedRace[]
  teams: SimulatedTeam[]
  year: number
}
export interface SimulatedDriver {
  code: string
  driver: SimulatedName
  points: number
  points_hi: number
  points_lo: number
  team: SimulatedName | null
  title: number
  wins: number
}
export interface SimulatedName {
  id: string
  name: string
}
export interface UserRace {
  circuit: string
  weekend: number
}
export interface SimulatedRace {
  circuit: string
  decided: number
  estimated: boolean
  weekend: number
  wet_qualifying: number
  winners: SimulatedWinner[]
}
export interface SimulatedWinner {
  chance: number
  driver: string
}
export interface SimulatedTeam {
  gain: number | null
  gain_margin: number | null
  points: number
  points_hi: number
  points_lo: number
  team: SimulatedName
  title: number
  wins: number
}
