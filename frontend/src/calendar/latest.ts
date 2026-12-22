import { useApi } from '../api/useApi'
import type { SeasonCalendar } from '../api/types/season-calendar'
import { seasonCalendar } from '../weekend/calendar'

/** The season people mean by "the calendar": next year's once its calendar is published, else this year's, else last year's. */
export function useLatestSeason(): number | null {
  const y = new Date().getUTCFullYear()
  const next = useApi(signal => seasonCalendar(y + 1, signal), [y])
  const now = useApi(signal => seasonCalendar(y, signal), [y])
  if (next.status === 'loading' || now.status === 'loading') return null
  if (next.status === 'ok' && next.data) return y + 1
  if (now.status === 'ok' && now.data) return y
  return y - 1
}
/** That season's calendar, once it is there. */
export function useLatestCalendar(): SeasonCalendar | null {
  const year = useLatestSeason()
  const cal = useApi(signal => year == null ? Promise.resolve(null) : seasonCalendar(year, signal), [year])
  return cal.status === 'ok' ? cal.data : null
}
