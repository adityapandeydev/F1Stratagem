/* Generated from contracts/api/v1/without-luck-titles.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface WithoutLuckTitles {
  seasons: LuckTitle[]
}
export interface LuckTitle {
  drivers: LuckTitleSide
  known: number
  over: boolean
  season: number
  teams: LuckTitleSide
}
export interface LuckTitleSide {
  champion: string
  people: LuckTitleName[]
  sets: LuckTitleSet[]
}
export interface LuckTitleName {
  code: string
  id: string
  name: string
  team: string
}
export interface LuckTitleSet {
  shares: LuckTitleShare[]
  undone: number
}
export interface LuckTitleShare {
  id: string
  share: number
}
