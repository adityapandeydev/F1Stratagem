// The calendar builder's routes and calendar arithmetic.
import { getJson } from '../api/client'
import { send } from '../account/account'
import type { CalendarVenues, Venue } from '../api/types/calendar-venues'
import type { CalendarBuild } from '../api/types/calendar-build'
import type { CalendarSimulation } from '../api/types/calendar-simulation'
import type { CalendarSimulationRequest } from '../api/types/calendar-simulation-request'
import type { CalendarBuildRequest } from '../api/types/calendar-build-request'
import type { CalendarOrder } from '../api/types/calendar-order'
import type { CalendarOrderRequest } from '../api/types/calendar-order-request'
import type { CalendarDocument } from '../api/types/calendar-document'
import type { CalendarSaved } from '../api/types/calendar-saved'
import type { CalendarList } from '../api/types/calendar-list'
import type { CalendarSavedRef } from '../api/types/calendar-saved-ref'

export type { Venue, CalendarDocument, CalendarBuild, CalendarOrder }

export const calendarApi = {
  venues: (signal?: AbortSignal) => getJson<CalendarVenues>('/api/v1/calendar/venues', signal),
  check: (req: CalendarBuildRequest, signal?: AbortSignal) => send<CalendarBuild>('POST', '/api/v1/calendar/check', req, signal),
  order: (req: CalendarOrderRequest, signal?: AbortSignal) => send<CalendarOrder>('POST', '/api/v1/calendar/order', req, signal),
  simulate: (req: CalendarSimulationRequest, signal?: AbortSignal) => send<CalendarSimulation>('POST', '/api/v1/calendar/simulate', req, signal),
  published: (signal?: AbortSignal) => getJson<CalendarList>('/api/v1/calendars', signal),
  mine: (signal?: AbortSignal) => getJson<CalendarList>('/api/v1/calendars/mine', signal),
  get: (id: number, signal?: AbortSignal) => getJson<CalendarSaved>(`/api/v1/calendars/${id}`, signal),
  create: (doc: CalendarDocument) => send<CalendarSavedRef>('POST', '/api/v1/calendars', doc),
  save: (id: number, doc: CalendarDocument) => send<CalendarSavedRef>('PUT', `/api/v1/calendars/${id}`, doc),
  publish: (id: number) => send<CalendarSavedRef>('POST', `/api/v1/calendars/${id}/publish`),
  unpublish: (id: number) => send<CalendarSavedRef>('POST', `/api/v1/calendars/${id}/unpublish`),
  remove: (id: number) => send<CalendarSavedRef>('DELETE', `/api/v1/calendars/${id}`),
}

// ---- calendar arithmetic shared by the builder's views (the API applies the same rules) ----

// A fan calendar has no real years: its seasons are Year 1, 2, 3..., and every year has the same 42 weekends. Each weekend has
// a reference Sunday (1 March, then every 7 days), which only gives its month and is never shown as a date. The climate table has
// the same weekends.

/** The weekends of every year: 1 (the first of March) to 42 (the second of December). */
export const WEEKENDS = Array.from({ length: 42 }, (_, k) => k + 1)
const reference = (w: number) => new Date(Date.UTC(2026, 2, 1 + 7 * (w - 1)))
/** The month of a weekend (0 = January). */
export const weekendMonth = (w: number) => reference(w).getUTCMonth()
/** Whether a weekend is in July or August, where the summer break is. */
export const inSummer = (w: number) => weekendMonth(w) === 6 || weekendMonth(w) === 7

const ORD = ['1st', '2nd', '3rd', '4th', '5th']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "April": the month a weekend is in, for a label too narrow for the whole of it. */
export const weekendMonthName = (w: number) => MONTHS[weekendMonth(w)]
/** A weekend's place in its month: "2nd". */
const weekendOrdinal = (w: number) => ORD[Math.floor((reference(w).getUTCDate() - 1) / 7)]
/** "2nd weekend of April". */
export const weekendLabel = (w: number) => `${weekendOrdinal(w)} weekend of ${MONTHS[weekendMonth(w)]}`
/** A venue's climate on a weekend. */
export const weekendClimate = (v: Venue | undefined, w: number) => v?.climate[w - 1]
/** A venue's climate on the weekend of a real date: its Sunday against that year's reference Sundays, as the table is made. */
export function dateClimate(v: Venue | undefined, date: string) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay()) % 7)
  return weekendClimate(v, Math.floor(((d.getTime() - Date.UTC(d.getUTCFullYear(), 2, 1)) / 86_400_000 + 3) / 7) + 1)
}

/** A calendar kept in a browser before fan calendars lost their real years (first season, seasons by year, races by date) in
 *  today's shape, as the saved ones were converted: the year counted from its first season, each race on the weekend whose
 *  reference Sunday is nearest to its day and month. Anything else is returned as it is. */
export function withoutRealYears(d: unknown): CalendarDocument {
  type Old = Omit<CalendarDocument, 'seasons'> & { first_season: number; seasons?: { season: number; races?: { circuit: string; date: string }[] }[] }
  if (!d || typeof d !== 'object' || !('first_season' in d)) return d as CalendarDocument
  const { first_season, seasons, ...rest } = d as Old
  const weekend = (date: string) => Math.min(42, Math.max(1, 1 + Math.round((Date.parse(`2026${date.slice(4)}T00:00:00Z`) - reference(1).getTime()) / (7 * 86_400_000))))
  return { ...rest, seasons: (seasons ?? []).map(s => ({ year: s.season - first_season + 1,
    races: (s.races ?? []).map(r => ({ circuit: r.circuit, weekend: weekend(String(r.date)) })).filter(r => Number.isFinite(r.weekend)) })) }
}

/** Years after which every rotation is back where it started, and the lines shown (as many as the largest rotation). */
export const cycleYears = (rot: string[][]) => rot.reduce((n, r) => { const g = (a: number, b: number): number => b ? g(b, a % b) : a; return r.length ? n / g(n, r.length) * r.length : n }, 1)
export const lineCount = (rot: string[][]) => Math.max(1, ...rot.map(r => r.length))

/** Which place of a rotation of n venues races in a year of the calendar (from 1). */
export const turn = (year: number, n: number) => (year - 1) % n
