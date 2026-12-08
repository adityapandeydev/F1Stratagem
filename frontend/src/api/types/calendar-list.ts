/* Generated from contracts/api/v1/calendar-list.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarList {
  calendars: CalendarListItem[]
}
export interface CalendarListItem {
  author: string
  featured: boolean
  first_season: number
  id: number
  races: number
  rotations: number
  status: string
  title: string
  updated: string
  venues: number
}
