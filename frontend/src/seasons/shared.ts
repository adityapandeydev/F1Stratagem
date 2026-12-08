import { getJson } from '../api/client'
import type { SeasonRaces } from '../api/types/season-races'
import type { Seasons } from '../api/types/seasons'

export const seasonsList = (signal: AbortSignal) => getJson<Seasons>('/api/v1/seasons', signal)
export const seasonRaces = (season: number, signal: AbortSignal) => getJson<SeasonRaces>(`/api/v1/seasons/${season}/races`, signal)

export const eventKey = (season: number, round: number) => `${season}-${String(round).padStart(2, '0')}`

/** "8 Mar" for a race date (a calendar date, shown as written). */
export const shortDate = (date: string) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** "8 March 2026" */
export const longDate = (date: string) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** "Australian GP" */
export const shortName = (name: string) => name.replace(/Grand Prix/, 'GP')

/** "Lewis Hamilton" from a results row's driver. */
export const fullName = (d: { given_name: string; family_name: string }) => `${d.given_name} ${d.family_name}`.trim()
