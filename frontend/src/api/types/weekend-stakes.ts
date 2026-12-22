/* Generated from contracts/api/v1/weekend-stakes.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface WeekendStakes {
  drivers: DriverStakes[]
  left: number
  most: number
  name: string
  round: number
  season: number
  sprint: boolean
  win: number
}
export interface DriverStakes {
  can_decide: boolean
  can_lead: boolean
  code: string
  id: string
  if_wins: FinishBelow[] | null
  name: string
  points: number
  position: number
  team: string
}
export interface FinishBelow {
  id: string
  name: string
  place: number
}
