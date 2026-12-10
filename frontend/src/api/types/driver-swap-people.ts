/* Generated from contracts/api/v1/driver-swap-people.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface DriverSwapPeople {
  as_of_event: string
  cars: PeopleCar[]
  drivers: PeopleDriver[]
  seasons: number[]
}
export interface PeopleCar {
  seasons: PeopleCarYear[]
  team: TeamRef
}
export interface PeopleCarYear {
  name: string
  season: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface PeopleDriver {
  code: string | null
  driver: DriverRef
  seasons: PeopleSeason[]
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface PeopleSeason {
  quali_skill: boolean
  race_skill: boolean
  season: number
  starts: number
  team: TeamRef
}
