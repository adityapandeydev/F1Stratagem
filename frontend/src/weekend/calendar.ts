import { useEffect, useState } from 'react'
import { ApiError, getJson } from '../api/client'
import type { SeasonCalendar, Weekend } from '../api/types/season-calendar'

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

export type NextWeekend = { weekend: Weekend; rounds: number; season: number }

/** The next weekend not yet run or cancelled (this season's, else next season's), with its season's round count;
 *  null when none is known; undefined while loading. */
export function useNextWeekend(): NextWeekend | null | undefined {
  const [next, setNext] = useState<NextWeekend | null | undefined>(undefined)
  useEffect(() => {
    const ctl = new AbortController()
    const year = new Date().getUTCFullYear()
    async function find() {
      for (const season of [year, year + 1]) {
        const cal = await seasonCalendar(season, ctl.signal)
        const weekend = cal?.weekends.find(w => w.status === 'upcoming')
        if (cal && weekend) return { weekend, rounds: cal.rounds, season }
      }
      return null
    }
    find().then(n => { if (!ctl.signal.aborted) setNext(n) }, () => { if (!ctl.signal.aborted) setNext(null) })
    return () => ctl.abort()
  }, [])
  return next
}

/** A season's round count ("of N"): the weekends not cancelled; null until known. */
export function useRoundCount(season: number | undefined): number | null {
  const [rounds, setRounds] = useState<number | null>(null)
  useEffect(() => {
    if (!season) return
    const ctl = new AbortController()
    seasonCalendar(season, ctl.signal).then(c => { if (!ctl.signal.aborted) setRounds(c?.rounds ?? null) }, () => {})
    return () => ctl.abort()
  }, [season])
  return rounds
}
