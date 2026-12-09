import { Fragment, useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, Loading } from '../ui/States'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { seasonCalendar } from '../weekend/calendar'
import type { SeasonCalendar, Weekend } from '../api/types/season-calendar'
import { distanceKm, greatCircle, region, sunsetUtc } from './geo'
import world from './world-dots.json'
import './calendar.css'

const DAY = 86_400_000
const W = 1600, H = 640, TOP = 80, BOTTOM = -58
const px = (lon: number, lat: number): [number, number] => [(lon + 180) / 360 * W, (TOP - lat) / (TOP - BOTTOM) * H]

type Stop = { w: Weekend; at: [number, number]; race: number | null; sprint: boolean; night: boolean }

/** The weekends that ran or will run (not cancelled), in date order, with their race start, sprint and night flags. */
function stops(cal: SeasonCalendar): Stop[] {
  return cal.weekends.filter(w => w.circuit.latitude != null && w.circuit.longitude != null).map(w => {
    const race = w.sessions.find(s => s.name === 'Race')
    const start = race ? Date.parse(race.start_utc) : null
    // the sunset of the race's local day: the one nearest the start (the race date is in UTC, which in the Americas can be the
    // day after the local date)
    const sunsets = [-1, 0, 1].map(k => sunsetUtc(new Date(Date.parse(w.date) + k * DAY).toISOString().slice(0, 10), w.circuit.latitude!, w.circuit.longitude!))
      .filter((x): x is number => x != null)
    const sunset = start == null || !sunsets.length ? null : sunsets.reduce((b, x) => Math.abs(x - start) < Math.abs(b - start) ? x : b)
    // under lights: the race (about 1 h 45 min) ends after local sunset
    const night = start != null && sunset != null && start + 105 * 60_000 > sunset
    return { w, at: [w.circuit.longitude!, w.circuit.latitude!] as [number, number], race: start, sprint: w.sessions.some(s => s.name === 'Sprint'), night }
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
  const all = cal.status === 'ok' && cal.data ? stops(cal.data) : []
  const running = all.filter(s => s.w.status !== 'cancelled')
  const months = running.length ? new Set(running.map(s => s.w.date.slice(0, 7))).size : 0
  const years = latest ? Array.from({ length: latest - 1949 }, (_, k) => latest - k) : []
  return <main className="championship calendar-page" aria-labelledby="calendar-title">
    <header className="champ-heading">
      <div>
        <p className="eyebrow">{year ?? ''} season{running.length ? ` · ${running.length} races · ${months} months` : ''}</p>
        <h1 id="calendar-title">Calendar</h1>
      </div>
      <div className="champ-actions analysis-pickers">
        <span className="season-pick"><ChampionshipPicker docked={false} label="Season" caption={year ? `Season ${year}` : 'Season'} value={String(year ?? '')}
          options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={k => setPicked(Number(k))}/></span>
        <Link className="cal-build" to="/calendar/fans">Fan calendars</Link>
        <Link className="cal-build primary" to="/calendar/build">Build your own ✦</Link>
      </div>
    </header>
    {cal.status === 'loading' || year == null ? <Loading/>
      : cal.status === 'error' || !cal.data ? <Empty>No calendar published for {year} yet.</Empty>
      // the previous season stays while the next loads; the new one's cards enter as it arrives
      : <Fragment key={cal.data.season}>
        <RouteCard stops={all} year={cal.data.season}/>
        <GlanceCard cal={cal.data} stops={all}/>
      </Fragment>}
  </main>
}

/** The season's route on a world map: every weekend in order, joined by great circles, with the travel figures. */
function RouteCard({ stops: all, year }: { stops: Stop[]; year: number }) {
  const s = all.filter(x => x.w.status !== 'cancelled')
  const [hover, setHover] = useState<number | null>(null)
  const next = s.findIndex(x => x.w.status === 'upcoming')
  const legs = s.slice(1).map((x, k) => ({ from: s[k], to: x, km: distanceKm(s[k].at, x.at), days: Math.round((Date.parse(x.w.date) - Date.parse(s[k].w.date)) / DAY) }))
  const travel = legs.reduce((t, l) => t + l.km, 0)
  const backs = legs.filter(l => l.days === 7).length
  // a triple header: three weekends in a row, a week apart
  const triples = legs.filter((l, k) => l.days === 7 && legs[k + 1]?.days === 7).length
  const regionChanges = legs.filter(l => region(l.from.w.circuit.country) !== region(l.to.w.circuit.country)).length
  const longest = legs.reduce<typeof legs[0] | null>((b, l) => !b || l.km > b.km ? l : b, null)
  const paths = useMemo(() => legs.map(l => greatCircle(l.from.at, l.to.at).map(seg => 'M' + seg.map(p => px(...p).map(v => v.toFixed(1)).join(',')).join(' L'))), [legs])
  if (!s.length) return null
  const first = s[0].w, last = s[s.length - 1].w
  const cancelled = all.filter(x => x.w.status === 'cancelled')
  const dots = (world as { dots: number[] }).dots
  const h = hover != null ? s[hover] : null
  const hl = hover != null && hover > 0 ? legs[hover - 1] : null
  return <Card className="champ-full cal-route" eyebrow="The route" title={`From ${first.circuit.locality} to ${last.circuit.locality}`}>
    <div className="cal-map">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The ${year} route on a world map`}>
        <g className="cal-land">{Array.from({ length: dots.length / 2 }, (_, k) => { const [x, y] = px(dots[2 * k], dots[2 * k + 1])
          return <circle key={k} cx={x.toFixed(1)} cy={y.toFixed(1)} r="2.1"/> })}</g>
        {paths.map((segs, k) => <g key={k} className="cal-leg" style={{ '--t': (k / Math.max(1, legs.length - 1)).toFixed(3) } as CSSProperties}
          data-on={hover === k + 1 || undefined}>{segs.map((d, j) => <path key={j} d={d}/>)}</g>)}
        {cancelled.map(x => { const [cx, cy] = px(...x.at)
          return <circle key={x.w.date + x.w.circuit.id} cx={cx} cy={cy} r="6" className="cal-stop cancelled"><title>{`${x.w.name} · cancelled`}</title></circle> })}
        {s.map((x, k) => { const [cx, cy] = px(...x.at)
          return <g key={x.w.date + x.w.circuit.id} className={'cal-stop' + (k === next ? ' next' : '') + (x.w.status === 'run' ? ' run' : '')}
            onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)} style={{ '--t': (k / Math.max(1, s.length - 1)).toFixed(3) } as CSSProperties}>
            <circle cx={cx} cy={cy} r={k === next ? 9 : 6}/>
            <circle cx={cx} cy={cy} r="16" className="hit"/>
            <text x={cx + 10} y={cy - 8}>{x.w.circuit.country_code}</text>
          </g> })}
      </svg>
      {h && <div className="cal-tip" style={{ left: `${px(...h.at)[0] / W * 100}%`, top: `${px(...h.at)[1] / H * 100}%` }}>
        <small>Round {h.w.round}{hover === s.length - 1 ? ' · the finale' : hover === 0 ? ' · the opener' : ''}</small>
        <b>{h.w.name}</b>
        <span>{new Date(h.w.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
          {hl ? ` · from ${hl.from.w.circuit.locality} · ${Math.round(hl.km).toLocaleString()} km · ${hl.days} days` : ''}</span>
      </div>}
    </div>
    <div className="cal-stats">
      <div><small>Travel</small><b>{Math.round(travel / 1000)}k km</b><span>between races, great circle</span></div>
      <div><small>Back-to-backs</small><b>{backs}</b><span>{triples ? `incl. ${triples} triple-header${triples > 1 ? 's' : ''}` : 'races a week apart'}</span></div>
      <div><small>Region changes</small><b>{regionChanges}</b><span>moves between world regions</span></div>
      {longest && <div><small>Longest trip</small><b>{Math.round(longest.km).toLocaleString()} km</b><span>{longest.from.w.circuit.locality} → {longest.to.w.circuit.locality}</span></div>}
    </div>
    <Method lead={`Every weekend of ${year} that ran or is still to run, in date order${cancelled.length ? '; cancelled weekends are hollow dots' : ''}.`}>
      Travel: the great-circle distance between consecutive venues, the shortest way over the Earth's surface; freight and people
      travel further. Back-to-back: two races a week apart; a triple-header is three in a row. Regions: Europe (with Baku, Istanbul
      and Sochi), the Middle East, Asia, Oceania, North America, South America and Africa. Land outline: Natural Earth (public
      domain).</Method>
  </Card>
}

/** Every weekend by month: venue, date, sprint and night races, which have run, the next one, cancelled and added weekends. */
function GlanceCard({ cal, stops: all }: { cal: SeasonCalendar; stops: Stop[] }) {
  const byMonth = new Map<string, Stop[]>()
  for (const s of all) byMonth.set(s.w.date.slice(0, 7), [...(byMonth.get(s.w.date.slice(0, 7)) ?? []), s])
  const nextKey = all.find(s => s.w.status === 'upcoming')
  const days = (s: Stop) => Math.ceil((Date.parse(s.w.date + 'T00:00:00Z') - Date.now()) / DAY)
  return <Card className="champ-full" eyebrow="Month by month" title="The season at a glance"
    actions={<p className="cal-legend"><span className="run"><i/>run</span><span className="next"><i/>next race</span><span><em className="spr">SPR</em>sprint</span>
      <span><em className="night">NIGHT</em>under lights</span></p>}>
    <div className="cal-months" style={{ '--n': byMonth.size } as CSSProperties}>{[...byMonth].map(([m, ss]) =>
      <section key={m}><h3>{new Date(m + '-15T12:00:00Z').toLocaleDateString(undefined, { month: 'short' })}</h3>
        {ss.map(s => <div key={s.w.date + s.w.circuit.id} className={'cal-chip ' + s.w.status + (s === nextKey ? ' next' : '')}
          title={`${s.w.name}${s.w.status === 'cancelled' ? ' · cancelled' : ''}${s.w.origin === 'added' ? ' · added after the calendar was published' : ''}`}>
          <b>{s.w.circuit.locality}</b>
          <span>{new Date(s.w.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
            {s === nextKey && days(s) >= 0 ? ` · in ${days(s)} day${days(s) === 1 ? '' : 's'}` : ''}</span>
          <p>{s.sprint && <em className="spr">SPR</em>}{s.night && <em className="night">NIGHT</em>}
            {s.w.status === 'cancelled' && <em className="cancel">cancelled</em>}{s.w.origin === 'added' && <em className="added">added</em>}</p>
        </div>)}
      </section>)}</div>
    <Method lead={`${cal.rounds} of ${cal.planned} planned weekends ${cal.rounds === cal.planned ? 'on the calendar' : 'still on the calendar'}.`}>
      A weekend is cancelled when it never got results while a later race of the season did, or when it left the schedule and its
      date passed. "Added" weekends joined after the calendar was first published. Under lights: the race (about 1 h 45 min from its
      start) ends after local sunset, worked out from the circuit's position and the race date. Dates are the race days.</Method>
  </Card>
}
