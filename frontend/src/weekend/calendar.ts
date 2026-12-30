import { useEffect, useState } from 'react'
import { ApiError, getJson } from '../api/client'
import type { SeasonCalendar, Weekend } from '../api/types/season-calendar'
import { useNow } from './live'

/** A season's official calendar; null when the season has none yet (not published). */
export async function seasonCalendar(season: number, signal?: AbortSignal): Promise<SeasonCalendar | null> {
  try {
    return await getJson<SeasonCalendar>('/api/v1/seasons/' + season + '/calendar', signal)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

/** When a weekend starts: its first session, else two days before its race date (UTC). */
export function weekendStart(w: Weekend): number {
  const first = w.sessions[0]?.start_utc
  return first ? Date.parse(first) : Date.parse(w.date + 'T00:00:00Z') - 2 * 86_400_000
}

const HOUR = 3_600_000
type Session = Weekend['sessions'][number]
/** How long a session can last (a race with its stops, the others their hour with room for a late start). */
const lasts = (name: string) => (name === 'Race' ? 3 : 1.25) * HOUR
export const sessionOver = (s: Session, now: number) => Date.parse(s.start_utc) + lasts(s.name) < now

/** A weekend stays on the page until half a day after its race started. */
const over = (w: Weekend, now: number) => {
  const race = w.sessions.at(-1)?.start_utc
  return race ? Date.parse(race) + 12 * HOUR < now : Date.parse(w.date + 'T00:00:00Z') + 36 * HOUR < now
}

/** `races`: the season's Grands Prix on the schedule, in order. */
export type NextWeekend = { weekend: Weekend; rounds: number; season: number; races: Weekend[] }

/** The weekend that runs or comes next (this season's, else next season's), with its season's round count; null when none is
 *  known; undefined while loading. Looked up again every quarter of an hour, for a page that stays open. */
export function useNextWeekend(): NextWeekend | null | undefined {
  const [next, setNext] = useState<NextWeekend | null | undefined>(undefined)
  const turn = Math.floor(useNow(60_000) / (HOUR / 4))
  useEffect(() => {
    const ctl = new AbortController()
    const year = new Date().getUTCFullYear()
    async function find() {
      for (const season of [year, year + 1]) {
        const cal = await seasonCalendar(season, ctl.signal)
        const weekend = cal?.weekends.find(w => w.status !== 'cancelled' && !over(w, Date.now()))
        if (cal && weekend) return { weekend, rounds: cal.rounds, season, races: cal.weekends.filter(w => w.round && w.status !== 'cancelled').sort((a, b) => a.round! - b.round!) }
      }
      return null
    }
    find().then(n => { if (!ctl.signal.aborted) setNext(n) }, () => { if (!ctl.signal.aborted) setNext(old => old ?? null) })
    return () => ctl.abort()
  }, [turn])
  return next
}
