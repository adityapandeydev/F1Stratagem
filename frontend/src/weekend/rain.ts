// The Weekend page's chance of rain: for the race until the weekend starts, then for the session running or next. More than a
// week before the weekend it is the 30-year record of the time of year, then the forecast for the session's hours (the API
// chooses); whether it is raining now comes from the timing feed.
import { useEffect, useState } from 'react'
import { getJson } from '../api/client'
import type { CircuitRain } from '../api/types/circuit-rain'
import { weekendStart, type NextWeekend } from './calendar'
import { useNow } from './live'

export type RainChance = { rain: CircuitRain; session: string }

// the hours of a session that count, as the API counts them
const SESSION = 2 * 3_600_000
const REFRESH = 30 * 60_000

/** The session the chance is for: the race before the weekend starts, then the first session that is not over. */
function rainSession(next: NextWeekend | null | undefined, now: number): { circuit: string; at: number; session: string } | null {
  if (!next) return null
  const w = next.weekend, race = { name: 'Race', start_utc: w.date + 'T12:00:00Z' }
  const sessions = w.sessions.length ? w.sessions : [race]
  const s = now < weekendStart(w) ? sessions.find(x => x.name === 'Race') ?? race : sessions.find(x => Date.parse(x.start_utc) + SESSION > now)
  return s ? { circuit: w.circuit.id, at: Date.parse(s.start_utc), session: s.name === 'Race' ? 'race' : s.name } : null
}

/** The chance of rain for the page's session, loaded again every half hour; null when there is none. */
export function useRain(next: NextWeekend | null | undefined): RainChance | null {
  const now = useNow(60_000)
  const s = rainSession(next, now), key = s ? `${s.circuit} ${s.at} ${s.session}` : ''
  const turn = Math.floor(now / REFRESH)
  const [got, setGot] = useState<(RainChance & { key: string }) | null>(null)
  useEffect(() => {
    if (!s) return
    const ctl = new AbortController()
    getJson<CircuitRain>(`/api/v1/circuits/${s.circuit}/rain?at=${new Date(s.at).toISOString().slice(0, 19)}Z`, ctl.signal)
      .then(rain => setGot({ rain, session: s.session, key }), () => {})
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, turn])
  return got?.key === key ? got : null
}

/** The Rain box: its value and the line under it. `raining`: what the timing feed says now; null outside a session. */
export function rainBox(c: RainChance | null, raining: boolean | null): { value: string; what: string } {
  const chance = c ? `${c.rain.chance} %` : null
  const what = !c ? '' : c.rain.source === 'climate' ? 'usual at this time of year' : `${c.session} forecast`
  if (raining) return { value: 'Raining', what: chance && c!.rain.source === 'forecast' ? `forecast ${chance}` : 'on track now' }
  if (raining === false) return chance ? { value: chance, what: 'dry on track now' } : { value: 'Dry', what: 'on track now' }
  return { value: chance ?? '–', what: what || 'no forecast yet' }
}
