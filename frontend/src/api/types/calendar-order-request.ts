/* Generated from contracts/api/v1/calendar-order-request.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarOrderRequest {
  races: number
  slots: Slot[]
}
export interface Slot {
  circuits: string[]
  weekend: number
}
