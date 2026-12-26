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
  code: string
  id: string
  name: string
  points: number
  position: number
  team: string
}
