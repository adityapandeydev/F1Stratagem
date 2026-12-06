// The API client: one typed function per route of contracts/api/v1. Types are generated (bun run gen:api).
import type { Constructor } from './types/constructor'
import type { Driver } from './types/driver'
import type { Event } from './types/event'
import type { EventQualifying } from './types/event-qualifying'
import type { EventResults } from './types/event-results'
import type { Season } from './types/season'
import type { SeasonStandings } from './types/season-standings'
import type { SeasonStats } from './types/season-stats'
import type { Seasons } from './types/seasons'

/** An error answered by the API ({"error": {"code", "message"}}), or a network failure (status 0). */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { signal, headers: { Accept: 'application/json' }, credentials: 'same-origin' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'network', 'Could not reach the server.')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const err = body?.error
    throw new ApiError(res.status, err?.code ?? 'http_' + res.status, err?.message ?? res.statusText)
  }
  return body as T
}

const q = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString()
  return s ? '?' + s : ''
}

export type Championship = 'drivers' | 'constructors'

export const api = {
  seasons: (signal?: AbortSignal) => getJson<Seasons>('/api/v1/seasons', signal),
  season: (season: number, signal?: AbortSignal) => getJson<Season>(`/api/v1/seasons/${season}`, signal),
  standings: (season: number, championship: Championship, asOf?: string, signal?: AbortSignal) =>
    getJson<SeasonStandings>(`/api/v1/seasons/${season}/standings${q({ championship, as_of: asOf })}`, signal),
  stats: (season: number, entity: 'driver' | 'constructor', asOf?: string, signal?: AbortSignal) =>
    getJson<SeasonStats>(`/api/v1/seasons/${season}/stats${q({ entity, as_of: asOf })}`, signal),
  event: (event: string, signal?: AbortSignal) => getJson<Event>(`/api/v1/events/${event}`, signal),
  results: (event: string, signal?: AbortSignal) => getJson<EventResults>(`/api/v1/events/${event}/results`, signal),
  qualifying: (event: string, signal?: AbortSignal) => getJson<EventQualifying>(`/api/v1/events/${event}/qualifying`, signal),
  driver: (id: string, asOf?: string, signal?: AbortSignal) => getJson<Driver>(`/api/v1/drivers/${id}${q({ as_of: asOf })}`, signal),
  constructor: (id: string, asOf?: string, signal?: AbortSignal) => getJson<Constructor>(`/api/v1/constructors/${id}${q({ as_of: asOf })}`, signal),
}
