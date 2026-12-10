import { Fragment, useState } from 'react'
import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { Empty, Loading } from '../ui/States'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { seasonCalendar } from '../weekend/calendar'
import type { SeasonCalendar } from '../api/types/season-calendar'
import { sunsetUtc } from './geo'
import { calendarApi } from './builderApi'
import { Changes, checkRules, DAY, RouteGlobe, RouteNumbers, Summary, WeekendList, WeekStrip, YourTurn, type Stop } from './CalendarViews'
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

/** The season the page opens on: next year's once its calendar is published, else this year's, else last year's. */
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
  const latest = useLatestSeason()
  const [picked, setPicked] = useState<number | null>(null)
  const year = picked ?? latest
  const cal = useApi(signal => year == null ? Promise.resolve(null) : seasonCalendar(year, signal), [year])
  const builder = useApi(signal => calendarApi.venues(signal), [])
  const all = cal.status === 'ok' && cal.data ? stops(cal.data) : []
  const run = all.filter(s => s.w.status !== 'cancelled')
  const ahead = run.filter(s => s.w.status === 'upcoming').length
  const now = new Date().getUTCFullYear()
  const recent = latest ? [latest - 2, latest - 1, latest] : []
  const years = latest ? Array.from({ length: latest - 1949 }, (_, k) => latest - k) : []
  const venues = builder.status === 'ok' ? new Map(builder.data.venues.map(v => [v.id, v])) : null
  return <main className="championship calendar-page" aria-labelledby="calendar-title">
    <header className="champ-heading cs-heading">
      <div>
        <p className="eyebrow">Calendar · {year ?? ''} season{run.length ? ahead ? ` · ${ahead} to go` : run.some(s => s.w.status === 'run') ? ' · complete' : ' · planned' : ''}</p>
        <h1 id="calendar-title">The {year ?? ''} calendar</h1>
        <p className="cs-lead">Every round of the season on the globe and weekend by weekend, with what changed from the calendar first published.</p>
      </div>
      <div className="champ-actions cs-actions">
        <span className="cs-years" role="group" aria-label="Season">{recent.map(y => <button key={y} type="button" aria-pressed={y === year} onClick={() => setPicked(y)}>{y}{y > now ? ' · planned' : ''}</button>)}
          <span className="season-pick"><ChampionshipPicker docked={false} label="Season" caption={year != null && !recent.includes(year) ? String(year) : 'Earlier'} value={String(year ?? '')}
            options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={k => setPicked(Number(k))}/></span></span>
        <Link className="cs-btn" to="/community">Fan calendars</Link>
        <Link className="cs-btn primary" to="/calendar/build">Build your own</Link>
      </div>
    </header>
    {cal.status === 'loading' || year == null ? <Loading/>
      : cal.status === 'error' || !cal.data ? <Empty>No calendar published for {year} yet.</Empty>
      // the previous season stays while the next loads; the new one's cards enter as it arrives
      : <Fragment key={cal.data.season}>
        <Summary cal={cal.data} all={all} checks={builder.status === 'ok' ? checkRules(all, builder.data.rules, cal.data.season) : builder.status === 'error' ? [] : null}/>
        <div className="cs-pair"><RouteGlobe all={all} year={cal.data.season}/><WeekendList cal={cal.data} all={all}/></div>
        <WeekStrip all={all} venues={venues}/>
        <div className="cs-pair two"><Changes all={all}/><RouteNumbers all={all} year={cal.data.season}/></div>
        <YourTurn all={all} year={cal.data.season}/>
      </Fragment>}
  </main>
}
