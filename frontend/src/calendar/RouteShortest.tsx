// The season's route against the shortest order of the same venues that keeps the builder's rules, and every season since 1970.
import { useState } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { CalendarRoutes, SeasonRouteSummary } from '../api/types/calendar-routes'
import type { CalendarSeasonRoute, RouteStop } from '../api/types/calendar-season-route'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Segments } from '../championship/Segments'
import { calendarRoute } from '../methods/other'
import { ZONE_COLOUR, zone } from './CalendarViews'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

/** A leg this long or more is drawn as a long haul. */
const LONG_KM = 5000
/** The chart starts here; earlier seasons had too few races to compare. */
const FIRST = 1970
/** The recent average the chart's line quotes. */
const RECENT = 2010

const VIEWS = ['This season', 'Every season'] as const
type View = typeof VIEWS[number]

const n = (x: number) => Math.round(x).toLocaleString()
const kmText = (x: number) => n(x) + ' km'
const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const longLegs = (r: RouteStop[]) => r.filter(s => s.leg_km >= LONG_KM).length
const compared = (s: SeasonRouteSummary): s is SeasonRouteSummary & { shortest_km: number } => s.shortest_km != null && s.shortest_km > 0

const tile = 'm-0 px-4.5 py-4 rounded-[18px] border border-line bg-surface-2 grid gap-1 content-start'
const tileSmall = 'text-[10.5px] tracking-[.12em] uppercase font-bold text-muted'
const tileB = 'text-[32px] font-light tracking-[-.03em] tabular-nums leading-[1.15] [&&]:upto-600:text-[26px]'
const tileSpan = 'text-[12.5px] text-muted'

function Ladder({ title, sub, stops, top, label }: { title: string; sub: string; stops: RouteStop[]; top: number; label: (s: RouteStop) => string }) {
  return <div className="min-w-0">
    <h3 className="mb-0.75 text-[15px] font-bold">{title}</h3>
    <p className="mb-3 text-[12.5px] text-muted">{sub}</p>
    <ol className="m-0 p-0 list-none grid gap-0.5">{stops.map((s, i) => <li key={s.circuit + i}
      className="h-6.75 gap-2 grid grid-cols-[48px_10px_minmax(0,120px)_minmax(0,1fr)_72px] items-center text-[13px] tabular-nums">
      <small className="text-muted text-[11.5px] whitespace-nowrap">{label(s)}</small>
      <i className="size-2.25 rounded-[3px]" style={{ background: ZONE_COLOUR[zone(s.country)] }}/>
      <b className="font-semibold truncate">{s.locality}</b>
      {i ? <u className={`block h-2 rounded-[4px] ${s.leg_km >= LONG_KM ? 'bg-worse opacity-75' : 'bg-[color-mix(in_srgb,var(--muted)_45%,transparent)]'}`}
        style={{ width: `${Math.max(1.5, s.leg_km / top * 100)}%` }}/> : <span/>}
      <span className="text-right text-muted text-[12px]">{i ? kmText(s.leg_km) : 'start'}</span>
    </li>)}</ol>
  </div>
}

/** Raced against the shortest order of the same venues, one pair of bars per season from 1970; hatched when not compared. */
function Seasons({ list, season }: { list: SeasonRouteSummary[]; season: number }) {
  const hist = list.filter(s => s.season >= FIRST && s.season <= season)
  if (!hist.length) return null
  const H = Math.max(...hist.map(h => h.real_km))
  const recent = hist.filter(h => h.season >= RECENT).filter(compared)
  const avg = recent.length ? recent.reduce((a, h) => a + h.real_km / h.shortest_km, 0) / recent.length : null
  const cols = { gridTemplateColumns: `repeat(${hist.length}, minmax(0, 1fr))` }
  const hatch = 'bg-[repeating-linear-gradient(135deg,var(--line)_0_2px,transparent_2px_5px)]'
  return <>
    <p className="mt-7.5 mb-1 text-[15px] font-bold">Every season since {hist[0].season}</p>
    <p className="mb-3.5 text-[12.5px] text-muted">Kilometres raced against the shortest order of the same venues.{avg != null && ` Since ${RECENT} the seasons travelled ${avg.toFixed(1)} times the shortest on average.`}</p>
    <div className="h-47.5 gap-0.75 grid items-end border-b border-line" style={cols} role="img"
      aria-label={`Kilometres raced and the shortest order of the same venues, ${hist[0].season} to ${hist[hist.length - 1].season}`}>
      {hist.map(h => { const now = h.season === season
        return <span key={h.season} className="relative h-full" {...tip({ who: String(h.season), rows: compared(h) ? [['Raced', kmText(h.real_km)], ['Shortest order', kmText(h.shortest_km)]] : [['Raced', kmText(h.real_km)]], foot: compared(h) ? `${(h.real_km / h.shortest_km).toFixed(1)} times the shortest` : `Not compared: ${h.why}` })}>
          <i className={`absolute bottom-0 inset-x-[8%] rounded-t-[3px] ${!compared(h) ? hatch : now ? 'bg-[color-mix(in_srgb,var(--text)_55%,transparent)]' : 'bg-[color-mix(in_srgb,var(--muted)_38%,transparent)]'}`}
            style={{ height: `${h.real_km / H * 100}%` }}/>
          {compared(h) && <i className="absolute bottom-0 inset-x-[22%] rounded-t-[3px] bg-better" style={{ height: `${h.shortest_km / H * 100}%` }}/>}
        </span> })}
    </div>
    <div className="mt-1.25 gap-0.75 grid text-[10.5px] text-muted" style={cols}>{hist.map(h =>
      <small key={h.season} className={`text-center whitespace-nowrap ${h.season === season ? 'text-ink font-bold' : ''}`}>{h.season % 10 === 0 || h.season === season ? h.season : ''}</small>)}</div>
    <p className="mt-3 gap-x-5 gap-y-2 flex flex-wrap text-[12.5px] text-muted">
      <span className="gap-1.75 inline-flex items-center"><i className="w-3.5 h-2.5 rounded-[3px] bg-[color-mix(in_srgb,var(--muted)_38%,transparent)]"/>raced</span>
      <span className="gap-1.75 inline-flex items-center"><i className="w-3.5 h-2.5 rounded-[3px] bg-better"/>shortest order of the same venues</span>
      <span className="gap-1.75 inline-flex items-center"><i className={`w-3.5 h-2.5 rounded-[3px] ${hatch}`}/>not comparable: under 16 races, or a venue raced twice</span>
    </p>
  </>
}

/** Could the season travel less? The page's season raced against the shortest order of its venues, and every season since 1970. */
export function RouteShortest({ season }: { season: number }) {
  const all = useApi(signal => getJson<CalendarRoutes>('/api/v1/calendar/routes', signal), [])
  const one = useApi(signal => getJson<CalendarSeasonRoute>(`/api/v1/seasons/${season}/calendar/route`, signal), [season])
  const r = one.status === 'ok' ? one.data : null
  const list = all.status === 'ok' ? all.data.seasons : []
  const here = r != null && r.shortest_km != null && r.shortest.length > 0
  const [pick, setPick] = useState<View>('This season')
  // nothing worked out yet (the search runs in the background after a start): the card waits
  if (!here && !list.some(compared)) return null
  const view: View = here ? pick : 'Every season'
  const cmp = list.filter(compared)
  const recent = cmp.filter(s => s.season >= RECENT)
  const avg = recent.length ? recent.reduce((a, s) => a + s.real_km / s.shortest_km, 0) / recent.length : null
  const closest = cmp.reduce<typeof cmp[0] | null>((b, s) => !b || s.real_km / s.shortest_km < b.real_km / b.shortest_km ? s : b, null)
  const top = here ? Math.max(...r.raced.map(s => s.leg_km), ...r.shortest.map(s => s.leg_km), 1) : 1
  const skipped = list.filter(s => s.season >= FIRST && s.season <= season && !compared(s))
  const notes: Note[] = []
  if (r && !here && r.why) notes.push([`${season} is not compared`, r.why])
  if (here && r.broken.length) notes.push([`The real ${season} calendar breaks ${r.broken.length === 1 ? 'one of the rules' : `${r.broken.length} of the rules`}`,
    <ul className="m-0 pl-4.5 list-disc">{r.broken.map(b => <li key={b}>{b}</li>)}</ul>])
  if (here && !r.proved) notes.push(['Not proved the shortest', `The search stopped before it had tried every order of ${r.races} venues: the shortest order shown is at most ${kmText(r.gap_km)} above the shortest possible.`])
  if (skipped.length) notes.push([`${skipped.length === 1 ? 'One season' : `${skipped.length} seasons`} not compared`,
    <ul className="m-0 pl-4.5 list-disc">{skipped.map(s => <li key={s.season}>{s.season}: {s.why}</li>)}</ul>])
  const lead = <>The shortest order knows only distance and these rules, not contracts, hosting fees or freight.{here && r.broken.length > 0 && ` The real ${season} calendar itself breaks ${r.broken.length === 1 ? 'one of them' : `${r.broken.length} of them`}.`}</>
  return <Card eyebrow="The route against the shortest" title="Could the season travel less?" table={view === 'This season' && r ? sheet(r.raced, { Stop: (_, i) => i + 1, 'The real order': s => s.locality, 'Distance to it (km)': s => s.leg_km, 'The shortest order': (_, i) => r.shortest[i]?.locality, 'Distance (km)': (_, i) => r.shortest[i]?.leg_km })
      : sheet(cmp, { Season: s => s.season, Races: s => s.races, 'Travelled (km)': s => s.real_km, 'The shortest order (km)': s => s.shortest_km, 'Longer than the shortest (%)': s => (s.real_km / s.shortest_km - 1) * 100 })}
    actions={here ? <Segments label="Season shown" options={VIEWS} value={view} change={setPick}/> : undefined}>
    <p className="card-sub">{view === 'This season' && here ? `The same ${r.races} venues` : 'Each season’s venues'} in the order that travels least while keeping the builder’s rules: no snow or freezing weekends, at most three races in a row, rest after a triple, a summer break.</p>
    {view === 'This season' && here ? <>
      <div className="mt-1.5 mb-6.5 gap-3.5 grid grid-cols-3 [&&]:upto-900:grid-cols-1">
        <p className={tile}><small className={tileSmall}>Raced</small><b className={tileB}>{kmText(r.real_km)}</b><span className={tileSpan}>race to race, great circle</span></p>
        <p className={tile}><small className={tileSmall}>Shortest order</small><b className={`${tileB} text-better`}>{kmText(r.shortest_km!)}</b>
          <span className={tileSpan}>{r.proved ? 'proved the shortest possible' : `at most ${kmText(r.gap_km)} above the shortest possible`}</span></p>
        <p className={tile}><small className={tileSmall}>Raced against shortest</small><b className={tileB}>{(r.real_km / r.shortest_km!).toFixed(1)} ×</b>
          <span className={tileSpan}>{longLegs(r.raced)} legs over {n(LONG_KM)} km, against {longLegs(r.shortest)}</span></p>
      </div>
      <div className="gap-10 grid grid-cols-2 [&&]:upto-1100:grid-cols-1">
        <Ladder title="As raced" sub="Round, venue, the leg flown to it" stops={r.raced} top={top} label={s => s.date ? day(s.date) : ''}/>
        <Ladder title="Shortest order" sub="The same venues; weekend from the first of March" stops={r.shortest} top={top} label={s => 'W' + s.weekend}/>
      </div>
    </> : <div className="mt-1.5 mb-2 gap-3.5 grid grid-cols-3 [&&]:upto-900:grid-cols-1">
      <p className={tile}><small className={tileSmall}>Seasons compared</small><b className={tileB}>{cmp.length}</b><span className={tileSpan}>{cmp.length ? `${cmp[0].season} to ${cmp[cmp.length - 1].season}` : ''}</span></p>
      <p className={tile}><small className={tileSmall}>Since {RECENT}</small><b className={tileB}>{avg != null ? `${avg.toFixed(1)} ×` : '–'}</b><span className={tileSpan}>raced against shortest, on average</span></p>
      <p className={tile}><small className={tileSmall}>Closest to its shortest</small><b className={tileB}>{closest ? closest.season : '–'}</b>
        <span className={tileSpan}>{closest ? `${(closest.real_km / closest.shortest_km).toFixed(1)} ×: ${kmText(closest.real_km)} against ${kmText(closest.shortest_km)}` : ''}</span></p>
    </div>}
    <Seasons list={list} season={season}/>
    <Method m={calendarRoute} lead={lead} notes={notes}/>
  </Card>
}
