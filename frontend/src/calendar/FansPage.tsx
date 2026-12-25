import { useTitle } from '../ui/title'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loaded } from '../ui/States'
import { Method } from '../ui/Method'
import { calendarBuild, venueClimate } from '../methods/other'
import { Segments } from '../championship/Segments'
import { RouteFigures, RouteGlobe, seasonSheet } from './BuilderCheck'
import { SeasonStrip, StripKey, ViewSwitch, km, type Row, type View } from './SeasonStrip'
import { calendarApi } from './builderApi'
import { nameVenues } from './names'
import { fromDocument, raceKm, yearRaces, yearsOf, type Venues } from './plan'
import type { CalendarListItem } from '../api/types/calendar-list'
import { SimulatedSeason, useSimulation } from './Simulated'
import { TEAM_TONE } from '../analysis/picked'
import { colour } from '../championship/standings'

const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Who would be champion most often in a calendar's first year, with the cars of today. */
export function ChampionLine({ c }: { c: CalendarListItem }) {
  const x = c.champion
  if (!x) return <small className="text-quiet text-[12px]">Simulated once its first year is complete</small>
  return <small className={`${TEAM_TONE} flex items-center gap-2 text-[12.5px] text-muted`} style={colour(x.team, x.season)}><i className="h-4 w-1 rounded-[2px] bg-(--c)"/><span><b className="text-ink text-[13px]">{x.driver}</b> most often champion, {Math.round(x.chance * 100)} %</span></small>
}

/** A list of saved calendars: author, shape, season simulation, and (status) whether each is a draft or published. */
export function CalendarList({ items, empty, href, status = false }: { items: CalendarListItem[]; empty: string; href: (c: CalendarListItem) => string; status?: boolean }) {
  if (!items.length) return <Empty>{empty}</Empty>
  return <ul className="fan-list gap-2 grid">{items.map(c => <li key={c.id}><Link className="px-3.5 py-3 gap-0.5 rounded-xl border border-line grid text-ink no-underline hover:border-muted" to={href(c)}>
    <b className="gap-2 flex items-baseline">{c.title}{status && <em className={'fan-status px-2 py-0.5 ml-auto rounded-pill border border-line not-italic text-[11px] font-[650] text-muted ' + c.status}>{c.status === 'published' ? 'published' : 'draft'}</em>}</b>
    <span className="text-muted text-[13px]">by {c.author}{c.featured ? ' · featured' : ''}</span>
    <small className="text-muted text-[13px]">{c.races} races a season · {c.venues} circuits{c.rotations ? ` · ${c.rotations} shared weekend${c.rotations > 1 ? 's' : ''}` : ''} · updated {day(c.updated)}</small>
    <ChampionLine c={c}/>
  </Link></li>)}</ul>
}

/** The calendar raced with today's cars: every year at once, so another year is there at once. */
function FanSimulation({ rows, year, venues, pick }: { rows: Row[]; year: number; venues: Venues; pick: ReactNode }) {
  return <SimulatedSeason state={useSimulation(rows)} year={year} venues={venues} pick={pick}/>
}

/** A published calendar, read only: a year's route on the globe with its figures, every year of the turns weekend by weekend,
 *  the author's reasoning when there is one. */
export function FanCalendarPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const cal = useApi(signal => calendarApi.get(Number(id), signal), [id])
  const venues = useApi(signal => calendarApi.venues(signal), [])
  useTitle(cal.status === 'ok' && cal.data.document.title, 'Fan calendar')
  const [line, setLine] = useState<number | null>(null)
  const [view, setView] = useState<View>('Region')
  const copy = (doc: object) => { localStorage.setItem('f1s.calendar.draft', JSON.stringify({ ...doc, title: '' })); navigate('/calendar/build') }
  return <main className="championship builder fan">
    <Loaded state={cal}>{c => <Loaded state={venues}>{v => {
      nameVenues(v.venues)
      const map = new Map(v.venues.map(x => [x.id, x]))
      const doc = c.document, { plan: { slots } } = fromDocument(doc)
      // as it was saved: an older calendar can have other weekends in another year
      const rows: Row[] = yearsOf(slots).map(year => { const races = doc.seasons.find(s => s.year === year)?.races
        return { year, races: races?.length ? [...races].sort((a, b) => a.weekend - b.weekend) : yearRaces(slots, year) } })
      const { year, races } = rows.find(r => r.year === line) ?? rows[0], shared = slots.filter(s => s.circuits.length > 1), broken = [...new Set(c.check.seasons.flatMap(s => s.broken))]
      const initials = c.author.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
      const cycle = c.check.cycle_years
      return <>
        <header className="champ-heading">
          <div>
            <p className="eyebrow"><Link to="/community">Community</Link> · fan calendar · {c.status === 'published' ? 'published' : 'draft'}</p>
            <h1>{doc.title}</h1>
            <p className="mt-3 gap-x-1.5 gap-y-1 flex flex-wrap items-center text-muted text-[14px]"><span className="mr-1.5 size-7 rounded-circle grid items-center justify-items-center text-[11px] font-extrabold text-white bg-transparent bg-[linear-gradient(135deg,#8b7cf6,#ff5c8a)]" aria-hidden="true">{initials}</span>{c.author} · updated {day(c.updated)} · {c.check.publishable
              ? <span className="text-[#4ade80] light:text-[#15803d]">passes every builder rule</span> : <span className="bad">breaks a builder rule</span>}</p>
          </div>
          <div className="gap-2 flex items-center flex-wrap justify-end">
            {c.mine && <Link className="b-btn" to={`/calendar/build/${c.id}`}>Edit</Link>}
            <button type="button" className="b-btn border-(color:--tab-ink) bg-transparent bg-(image:--tab-ink) text-tab-ink-text [box-shadow:var(--tab-ink-shadow,none)] [&:not(:disabled)]:hover:border-muted" onClick={() => copy(doc)}>Copy to my builder</button>
          </div>
        </header>
        {doc.philosophy.trim() && <blockquote className="px-6 py-4.5 rounded-l-none rounded-r-2xl border-l-3 border-l-[#ff5c8a] bg-ink-3"><p className="max-w-[900px] text-[16px] leading-[1.6] whitespace-pre-line">{doc.philosophy}</p><footer className="mt-2 text-quiet text-[12.5px]">{c.author}, on this calendar</footer></blockquote>}

        <Card eyebrow={`Year ${year}`} title={`${races.length} races, ${km(raceKm(races, map))}`}
          actions={rows.length > 1 ? <Segments label="Year" options={rows.map(r => `Year ${r.year}`)} value={`Year ${year}`} change={y => setLine(Number(y.slice(5)))}/> : null}>
          <div className="gap-x-12 gap-y-7 grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-center upto-1100:grid-cols-1">
            <RouteGlobe races={races} venues={map} label={`The Year ${year} route of ${doc.title} on a globe, every round numbered`}/>
            <div className="grid grid-cols-2 gap-x-8 gap-y-8 upto-480:grid-cols-1"><RouteFigures races={races} venues={map} year={year}/></div>
          </div>
        </Card>

        <Card eyebrow={rows.length > 1 ? 'The seasons, weekend by weekend' : 'The season, weekend by weekend'} title={shared.length ? `${shared.length} weekend${shared.length === 1 ? '' : 's'} where circuits take turns` : 'Every year the same'}
          actions={<ViewSwitch view={view} setView={setView}/>} table={seasonSheet(slots, map)}>
          <SeasonStrip rows={rows} venues={map} rules={v.rules} view={view} shared={id => shared.some(s => s.circuits.includes(id))}/>
          <StripKey view={view} races={rows.flatMap(r => r.races)} venues={map} turns={rows.length > 1}/>
          {broken.length > 0 && <ul className="mt-2 gap-0.5 text-worse text-[13px] grid">{broken.map(b => <li key={b}>{b}</li>)}</ul>}
          <Method m={view === 'Climate' ? venueClimate : calendarBuild} lead={cycle > rows.length ? `Circuits take turns in twos and threes, so the whole pattern repeats every ${cycle} years.` : undefined}/>
        </Card>

        <FanSimulation rows={rows} year={year} venues={map} pick={rows.length > 1 && <Segments label="Year" options={rows.map(r => `Year ${r.year}`)} value={`Year ${year}`} change={y => setLine(Number(y.slice(5)))}/>}/>

        <Card share={false} eyebrow="Fans" title="Likes and comments">
          <Empty>Coming: like the calendars you would race, and talk each one over with its author.</Empty>
        </Card>
      </>
    }}</Loaded>}</Loaded>
  </main>
}
