// The chance of rain in every session of a weekend: how often it rains there at that time of year, from about a week before the
// forecast for the session's hours (the API chooses). Whether it is raining now comes from the timing feed.
import { useEffect, useState } from 'react'
import { ApiError, getJson } from '../api/client'
import type { CircuitRain } from '../api/types/circuit-rain'
import { sessionOver, type NextWeekend } from './calendar'
import { useNow } from './live'

const REFRESH = 30 * 60_000

/** By the session's start: its chance, or null when there is no record for the circuit; loaded again every half hour. */
export type Rains = ReadonlyMap<string, CircuitRain | null>

export function useRains(next: NextWeekend | null | undefined): Rains {
  const now = useNow(60_000)
  const circuit = next?.weekend.circuit.id
  const asked = next?.weekend.sessions.filter(s => !sessionOver(s, now)).map(s => s.start_utc) ?? []
  const key = circuit ? circuit + ' ' + asked.join(' ') : ''
  const [got, setGot] = useState<{ circuit?: string; rains: Rains }>({ rains: new Map() })
  useEffect(() => {
    if (!circuit || !asked.length) return
    const ctl = new AbortController()
    Promise.all(asked.map(at => getJson<CircuitRain>(`/api/v1/circuits/${circuit}/rain?at=${new Date(at).toISOString().slice(0, 19)}Z`, ctl.signal)
      .then(r => [at, r] as const, e => e instanceof ApiError && e.status === 404 ? [at, null] as const : undefined)))
      // one that failed to load keeps what it had
      .then(all => { if (!ctl.signal.aborted) setGot(old => ({ circuit, rains: new Map([...(old.circuit === circuit ? old.rains : []), ...all.filter(x => x !== undefined)]) })) })
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, Math.floor(now / REFRESH)])
  return got.circuit === circuit ? got.rains : new Map()
}

/** What the figures are, in one line for the whole weekend. */
export function rainSource(rains: Rains): string {
  const kinds = new Set([...rains.values()].filter(r => r !== null).map(r => r.source))
  const past = 'how often it rained here at this time of year'
  return !kinds.size ? '' : 'Chance of rain: ' + (kinds.size > 1 ? `the forecast, and for the later sessions ${past}` : kinds.has('climate') ? past : 'the forecast for each session')
}

/** The Rain line of the weather: during a session what the timing feed says now, otherwise the chance. `raining`: null outside a session. */
export function rainNow(rain: CircuitRain | null | undefined, raining: boolean | null): { value: string; what: string } {
  const chance = rain ? `${rain.chance} %` : null
  if (raining) return { value: 'Raining', what: rain?.source === 'forecast' ? `forecast ${chance}` : 'on track now' }
  if (raining === false) return { value: 'Dry', what: `on track now${chance ? `; chance of rain ${chance}${rain!.source === 'climate' ? ', usual at this time of year' : ''}` : ''}` }
  return { value: chance ?? '–', what: !rain ? 'no forecast yet' : rain.source === 'climate' ? 'usual at this time of year' : 'forecast' }
}
