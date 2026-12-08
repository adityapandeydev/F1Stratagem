import { useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'

/** Days before the first race weekend of a season at which the Championship page moves to that season. */
const LEAD_DAYS = 14
const DAY = 86_400_000

/** The UTC moment the Championship page moves to a season: two weeks before the first day of its first race weekend, which
 *  starts two days before the race (Friday for a Sunday race; Thursday for a Saturday race, as at Las Vegas). */
export function switchMoment(firstRaceDate: string): number {
  return Date.parse(firstRaceDate + 'T00:00:00Z') - 2 * DAY - LEAD_DAYS * DAY
}

/** The season the Championship page opens on: the previous season until two weeks before the first race weekend of the
 *  next one (UTC). `null` while the calendar is loading. */
export function useDefaultSeason(): number | null {
  const [season, setSeason] = useState<number | null>(null)
  useEffect(() => {
    const ctl = new AbortController()
    const now = Date.now()
    const year = new Date(now).getUTCFullYear()
    async function pick() {
      // the next calendar year's season can be due already (a season starting in early January), then this year's
      for (const candidate of [year + 1, year]) {
        try {
          const s = await api.season(candidate, ctl.signal)
          const first = [...s.events].sort((a, b) => a.round - b.round)[0]
          if (first && now >= switchMoment(first.date)) return candidate
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 404)) throw error
        }
      }
      return year - 1
    }
    pick().then(y => { if (!ctl.signal.aborted) setSeason(y) }, () => { if (!ctl.signal.aborted) setSeason(year) })
    return () => ctl.abort()
  }, [])
  return season
}
