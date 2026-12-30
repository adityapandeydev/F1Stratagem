import { useEffect, useState } from 'react'
import { seasonCalendar, weekendStart } from '../weekend/calendar'

/** Days before the first race weekend of a season at which the Championship page moves to that season. */
const LEAD_DAYS = 14
const DAY = 86_400_000

/** The UTC moment the Championship page moves to a season: two weeks before the first day of its first race weekend
 *  (its first session; without session times, two days before the race). */
function switchMoment(firstWeekendStart: number): number {
  return firstWeekendStart - LEAD_DAYS * DAY
}

/** The season the Championship page opens on: the previous season until two weeks before the first race weekend of the
 *  next one (UTC), from the official calendar. `null` while the calendar is loading. `wanted`: looked up only then. */
let known: number | null = null
export function useDefaultSeason(wanted = true): number | null {
  const [season, setSeason] = useState(known)
  useEffect(() => {
    if (!wanted) return
    const ctl = new AbortController()
    const now = Date.now()
    const year = new Date(now).getUTCFullYear()
    async function pick() {
      // the next calendar year's season can be due already (a season starting in early January), then this year's
      for (const candidate of [year + 1, year]) {
        const first = (await seasonCalendar(candidate, ctl.signal))?.weekends.find(w => w.status !== 'cancelled')
        if (first && now >= switchMoment(weekendStart(first))) return candidate
      }
      return year - 1
    }
    pick().then(y => { if (!ctl.signal.aborted) setSeason(known = y) }, () => { if (!ctl.signal.aborted) setSeason(year) })
    return () => ctl.abort()
  }, [wanted])
  return season
}
