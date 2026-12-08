// The calendar builder's routes and calendar arithmetic.
import { getJson } from '../api/client'
import { send } from '../account/account'
import type { CalendarVenues, Venue } from '../api/types/calendar-venues'
import type { CalendarBuild } from '../api/types/calendar-build'
import type { CalendarBuildRequest } from '../api/types/calendar-build-request'
import type { CalendarDocument } from '../api/types/calendar-document'
import type { CalendarSaved } from '../api/types/calendar-saved'
import type { CalendarList } from '../api/types/calendar-list'
import type { CalendarSavedRef } from '../api/types/calendar-saved-ref'

export type { Venue, CalendarDocument, CalendarBuild }

export const calendarApi = {
  venues: (signal?: AbortSignal) => getJson<CalendarVenues>('/api/v1/calendar/venues', signal),
  check: (req: CalendarBuildRequest, signal?: AbortSignal) => send<CalendarBuild>('POST', '/api/v1/calendar/check', req, signal),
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

/** The Sundays a season may race on: first Sunday of March to the second Sunday of December (YYYY-MM-DD). */
export function seasonSundays(year: number): string[] {
  const d = new Date(Date.UTC(year, 2, 1))
  while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1)
  const end = new Date(Date.UTC(year, 11, 1))
  while (end.getUTCDay() !== 0) end.setUTCDate(end.getUTCDate() + 1)
  end.setUTCDate(end.getUTCDate() + 7)
  const out: string[] = []
  for (; d <= end; d.setUTCDate(d.getUTCDate() + 7)) out.push(d.toISOString().slice(0, 10))
  return out
}

/** The climate table's week of the year (1-52) of a date. */
export function climateWeek(date: string): number {
  const d = Date.parse(date + 'T00:00:00Z'), start = Date.UTC(Number(date.slice(0, 4)), 0, 1)
  return Math.min(52, Math.floor((d - start) / 86_400_000 / 7) + 1)
}

const ORD = ['1st', '2nd', '3rd', '4th', '5th']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "2nd weekend of April". */
export function weekLabel(date: string): string {
  const day = Number(date.slice(8, 10)), m = Number(date.slice(5, 7)) - 1
  return `${ORD[Math.floor((day - 1) / 7)]} weekend of ${MONTHS[m]}`
}

/** Seasons after which every rotation is back where it started, and the lines shown (as many as the largest rotation). */
export const cycleYears = (rot: string[][]) => rot.reduce((n, r) => { const g = (a: number, b: number): number => b ? g(b, a % b) : a; return r.length ? n / g(n, r.length) * r.length : n }, 1)
export const lineCount = (rot: string[][]) => Math.max(1, ...rot.map(r => r.length))

/** The venues racing in a season of the calendar. */
export const seasonVenues = (doc: CalendarDocument, season: number) =>
  [...doc.permanent, ...doc.rotations.filter(r => r.length).map(r => r[(season - doc.first_season) % r.length])]
