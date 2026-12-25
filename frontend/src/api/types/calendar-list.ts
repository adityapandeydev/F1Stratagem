/* Generated from contracts/api/v1/calendar-list.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarList {
  calendars: CalendarListItem[]
}
export interface CalendarListItem {
  author: string
  champion: CalendarChampion | null
  featured: boolean
  id: number
  races: number
  rotations: number
  status: string
  title: string
  updated: string
  venues: number
}
export interface CalendarChampion {
  chance: number
  driver: string
  season: number
  team: string
}
