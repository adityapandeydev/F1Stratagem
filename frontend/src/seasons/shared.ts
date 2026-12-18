import { arm } from '../motion/engine'
import { useEffect, useState } from 'react'
import { ApiError, getJson } from '../api/client'
import type { ApiState } from '../api/useApi'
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

const cache = new Map<string, unknown>()
const inflight = new Map<string, Promise<unknown>>()

function fetchOnce<T>(path: string): Promise<T> {
  if (cache.has(path)) return Promise.resolve(cache.get(path) as T)
  let p = inflight.get(path) as Promise<T> | undefined
  if (!p) {
    p = getJson<T>(path).then(d => { cache.set(path, d); return d }).finally(() => inflight.delete(path))
    inflight.set(path, p)
  }
  return p
}

/** Loads a race page's data ahead (the previous and next race), so stepping to it shows it at once. */
export function prefetch(path: string) {
  fetchOnce(path).catch(() => undefined)
}

/** Like useApi for one path, but starts from data already loaded or prefetched (no loading flash). */
export function useCachedJson<T>(path: string): ApiState<T> {
  const [state, setState] = useState<{ path: string; s: ApiState<T> }>(() =>
    ({ path, s: cache.has(path) ? { status: 'ok', data: cache.get(path) as T } : { status: 'loading' } }))
  useEffect(() => {
    let live = true
    if (cache.has(path)) setState({ path, s: { status: 'ok', data: cache.get(path) as T } })
    else {
      setState({ path, s: { status: 'loading' } })
      fetchOnce<T>(path).then(
        data => { if (live) { arm(); setState({ path, s: { status: 'ok', data } }) } },
        e => { if (live) setState({ path, s: { status: 'error', error: e instanceof ApiError ? e : new ApiError(0, 'unknown', String(e)) } }) })
    }
    return () => { live = false }
  }, [path])
  return state.path === path ? state.s : cache.has(path) ? { status: 'ok', data: cache.get(path) as T } : { status: 'loading' }
}

export const resultsPath = (key: string, session: 'race' | 'sprint') => `/api/v1/events/${key}/results?session=${session}`
export const qualifyingPath = (key: string) => `/api/v1/events/${key}/qualifying`
