import { useTitle } from '../ui/title'
import { Frames } from '../ui/Frames'
import { Fragment } from 'react'
import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { Empty } from '../ui/States'
import { seasonCalendar } from '../weekend/calendar'
import type { SeasonCalendar } from '../api/types/season-calendar'
import { sunsetUtc } from './geo'
import { calendarApi } from './builderApi'
import { Changes, DAY, RouteGlobe, RouteNumbers, Summary, WeekendList, WeekStrip, YourTurn, type Stop } from './CalendarViews'
import { RouteShortest } from './RouteShortest'
import { AddToCalendar } from './AddToCalendar'
import './calendar.css'

/** Every weekend (cancelled ones too), with its race start, sprint and night flags. */
function stops(cal: SeasonCalendar): Stop[] {
  return cal.weekends.map(w => {
    const has = w.circuit.latitude != null && w.circuit.longitude != null
    const race = w.sessions.find(s => s.name === 'Race')
    const start = race ? Date.parse(race.start_utc) : null
    // the sunset of the race's local day: the one nearest the start (the race date is in UTC, which in the Americas can be the
    // day after the local date)
    const sunsets = !has ? [] : [-1, 0, 1].map(k => sunsetUtc(new Date(Date.parse(w.date) + k * DAY).toISOString().slice(0, 10), w.circuit.latitude!, w.circuit.longitude!))
      .filter((x): x is number => x != null)
    const sunset = start == null || !sunsets.length ? null : sunsets.reduce((b, x) => Math.abs(x - start) < Math.abs(b - start) ? x : b)
    // under lights: the race (about 1 h 45 min) ends after local sunset
    const night = start != null && sunset != null && start + 105 * 60_000 > sunset
    return { w, at: has ? [w.circuit.longitude!, w.circuit.latitude!] as [number, number] : null, race: start, sprint: w.sessions.some(s => s.name === 'Sprint'), night }
  })
}

/** The one season the page shows: next year's once its calendar is published, else this year's, else last year's. Earlier
 *  seasons are in History. */
function useLatestSeason(): number | null {
  const y = new Date().getUTCFullYear()
  const next = useApi(signal => seasonCalendar(y + 1, signal), [y])
  const now = useApi(signal => seasonCalendar(y, signal), [y])
  if (next.status === 'loading' || now.status === 'loading') return null
  if (next.status === 'ok' && next.data) return y + 1
  if (now.status === 'ok' && now.data) return y
  return y - 1
}

export function CalendarPage() {
  const year = useLatestSeason()
  useTitle(year ? `The ${year} calendar` : 'Calendar')
  const cal = useApi(signal => year == null ? Promise.resolve(null) : seasonCalendar(year, signal), [year])
  const builder = useApi(signal => calendarApi.venues(signal), [])
  const all = cal.status === 'ok' && cal.data ? stops(cal.data) : []
  const run = all.filter(s => s.w.status !== 'cancelled')
  const ahead = run.filter(s => s.w.status === 'upcoming').length
  const venues = builder.status === 'ok' ? new Map(builder.data.venues.map(v => [v.id, v])) : null
  return <main className="championship calendar-page" aria-labelledby="calendar-title">
    <header className="champ-heading">
      <div>
        <p className="eyebrow">Calendar · {year ?? ''} season{run.length ? ahead ? ` · ${ahead} to go` : run.some(s => s.w.status === 'run') ? ' · complete' : ' · planned' : ''}</p>
        <h1 className="tracking-[-.045em]" id="calendar-title">The {year ?? ''} calendar</h1>
        <p className="mt-2.5 max-w-[640px] text-muted text-[16px] leading-[1.5]">Every round of the season on the globe and weekend by weekend, with what changed from the calendar first published.</p>
      </div>
      <div className="champ-actions gap-2 flex flex-wrap items-center justify-end relative z-3 [&&]:upto-1080:justify-start">
        {year != null && cal.status === 'ok' && cal.data && <AddToCalendar year={cal.data.season} buttonClass="px-4.5 py-2.75 rounded-[14px] border border-line inline-flex items-center bg-surface text-ink no-underline text-[14.5px] font-semibold hover:border-muted gap-2.5 cursor-pointer"/>}
        <Link className="px-4.5 py-2.75 rounded-[14px] border border-line inline-flex items-center bg-surface text-ink no-underline text-[14.5px] font-semibold hover:border-muted" to="/community">Fan calendars</Link>
        <Link className="px-4.5 py-2.75 rounded-[14px] border border-transparent inline-flex items-center bg-transparent bg-(image:--tab-ink) text-tab-ink-text no-underline text-[14.5px] font-semibold shadow-(--tab-ink-shadow)" to="/calendar/build">Build your own</Link>
      </div>
    </header>
    {cal.status === 'loading' || year == null ? <Frames of="calendar"/>
      : cal.status === 'error' || !cal.data ? <Empty>No calendar published for {year} yet.</Empty>
      : <Fragment key={cal.data.season}>
        <Summary cal={cal.data} all={all}/>
        <div className="gap-4.5 grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-stretch [&&]:upto-1100:grid-cols-[1fr]"><RouteGlobe all={all} year={cal.data.season}/><WeekendList cal={cal.data} all={all}/></div>
        <WeekStrip all={all} venues={venues}/>
        <div className="gap-4.5 grid grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] items-start [&&]:upto-1100:grid-cols-[1fr]"><Changes all={all}/><RouteNumbers all={all} year={cal.data.season}/></div>
        <RouteShortest season={cal.data.season}/>
        <YourTurn all={all} year={cal.data.season}/>
      </Fragment>}
  </main>
}
