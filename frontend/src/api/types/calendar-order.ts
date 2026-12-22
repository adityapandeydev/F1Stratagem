/* Generated from contracts/api/v1/calendar-order.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface CalendarOrder {
  none: string | null
  proved: boolean
  slots: Slot[]
  total_km: number
  was_km: number | null
}
export interface Slot {
  circuits: string[]
  weekend: number
}
