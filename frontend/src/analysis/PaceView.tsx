import { CardKit } from '../share/Tools'
import { pacePicture } from '../share/PacePicture'
import { sheet } from '../share/sheet'
import { Method, type Note } from '../ui/Method'
import { paceCarQuali, paceCarRace, paceTeamQuali, paceTeamRace } from '../methods/car'
import { useState } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Empty, Loading } from '../ui/States'
import { CarAndDrivers } from './CarAndDrivers'
import { BoardKey, PaceBoard, cellValue, fmtGap, type BoardRow, type Shows, type Unit } from './PaceBoard'
import { Segments } from '../championship/Segments'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import type { PaceSeasonRow } from '../api/types/analysis-pace-season'
import { tip } from '../ui/tip'

const paceChip = 'px-3 py-2 rounded-[99px] border border-line text-muted text-[12.5px] whitespace-nowrap'

const controls = 'pace-controls gap-x-3 gap-y-3 flex flex-wrap items-end'

type Session = 'race' | 'qualifying'

const measures = (session: Session) => session === 'race'
  ? { team: 'team-race-pace', car: 'car-race-pace', skill: 'driver-race-skill' }
  : { team: 'team-qualifying-pace', car: 'car-qualifying-pace', skill: 'driver-qualifying-skill' }

/** Race or qualifying pace for a season or one race: the race's gaps with their ranges (or the season average) beside
 *  the gap race by race, every race at a glance under them, and each car with an average driver against the same car with its own. */
export function PaceView({ session, year, round, codes }: { session: Session; year: number; round?: number; codes: Map<string, string> }) {
  const m = measures(session)
  const [view, setView] = useState<'Team pace' | 'Car only'>('Team pace')
  const [average, setAverage] = useState<'Mean' | 'Median' | 'Last 5'>('Mean')
  const [unit, setUnit] = useState<Unit>('Percent')
  const [scale, setScale] = useState<'As measured' | 'Rebased to 0'>('As measured')
  const [races, setRaces] = useState<'All races' | 'Common races'>('All races')
  const common = session === 'race' && races === 'Common races'  // qualifying has no such choice
  const [shows, setShows] = useState<Shows>('Gap to the fastest')
  const measure = view === 'Car only' ? m.car : m.team
  const key = round ? eventKey(year, round) : undefined
  const event = useApi(signal => key ? api.paceEvent(measure, key, signal) : Promise.resolve(null), [measure, key])
  const season = useApi(signal => api.paceSeason(measure, year, key, signal), [measure, year, key])
  const events = useApi(signal => api.paceSeasonEvents(measure, year, signal), [measure, year])

  const seasonRows: PaceSeasonRow[] = season.status === 'ok'
    ? season.data.views.find(v => v.view === (common ? 'common events' : 'all events'))?.rows ?? [] : []
  // form: each team's plain average over its last five measured races (up to the race picked)
  const last5 = new Map<string, number>(), last5n = new Map<string, number>()
  if (events.status === 'ok') {
    const upTo = events.data.events.filter(e => !round || e.event.round <= round)
    const ids = new Set(upTo.flatMap(e => e.rows.map(r => r.team.id)))
    for (const id of ids) {
      const vs = upTo.map(e => cellValue(e.rows.find(x => x.team.id === id), unit)).filter((v): v is number => v != null).slice(-5)
      if (vs.length >= 3) { last5.set(id, vs.reduce((a, b) => a + b, 0) / vs.length); last5n.set(id, vs.length) }
    }
  }
  const seasonValue = (r: PaceSeasonRow) => {
    if (average === 'Last 5') return last5.get(r.team.id) ?? null
    const reb = scale === 'Rebased to 0'
    const v = unit === 'Percent'
      ? (average === 'Mean' ? (reb ? r.rebased_mean_pct : r.mean_pct) : (reb ? r.rebased_median_pct : r.median_pct))
      : (average === 'Mean' ? (reb ? r.rebased_mean_s : r.mean_s) : (reb ? r.rebased_median_s : r.median_s))
    return v ?? null
  }
  // these three order the season: one race has a single gap, and the last five races are taken as measured
  const one = !!round && 'Changes the order of the whole season. One race has a single gap.', five = one || average === 'Last 5' && 'The last 5 races are always taken as measured.'
  /** the races a team was measured at, of those the average is over */
  const measured = (r: PaceSeasonRow) => Math.min(r.events, r.events_in_view)
  const order = [...seasonRows].sort((a, b) => (seasonValue(a) ?? 99) - (seasonValue(b) ?? 99)).map(r => r.team.id)
  const noun = session === 'race' ? 'race' : 'qualifying'

  // the board: one line for each team, in the order of the race picked, else of the season
  const names = new Map(events.status === 'ok' ? events.data.events.flatMap(e => e.rows.map(r => [r.team.id, r.team.name] as const)) : [])
  const here = round && event.status === 'ok' ? event.data?.rows ?? [] : []
  // seconds for one percent of the lap at this race, for the ranges in seconds
  const ratios = here.flatMap(r => r.gap_pct && r.gap_s != null ? [r.gap_s / r.gap_pct] : []).sort((a, b) => a - b), perPct = ratios[Math.floor(ratios.length / 2)] ?? 0
  const conv = (pct: number) => unit === 'Percent' ? pct : pct * perPct
  const reasons = event.status === 'ok' ? event.data?.reasons ?? [] : []
  const absent = event.status === 'error' && event.error.status === 404 ? 'Not measured at this race.' : event.status === 'error' ? 'The figures could not be loaded.' : 'No figure for this team at this race.'
  const board = [...names].map(([id, name]): BoardRow => {
    if (round) {
      const r = here.find(x => x.team.id === id), v = r?.gap_pct != null ? r.gap_s == null || unit === 'Percent' ? conv(r.gap_pct) : r.gap_s : null
      return { id, name, value: v, faint: r && !r.counted, why: r?.flags.join(', ') || absent, range: r?.lo80_pct != null && r.hi80_pct != null ? [conv(r.lo80_pct), conv(r.hi80_pct)] : undefined,
        foot: r && [r.drivers.length > 0 && `from ${r.drivers.map(d => d.name).join(', ')}`, r.flags.join(', ')].filter(Boolean).join(' · ') || undefined }
    }
    const r = seasonRows.find(x => x.team.id === id), n = average === 'Last 5' ? last5n.get(id) : r && measured(r)
    return { id, name, value: r ? seasonValue(r) : null, under: n ? `${n} ${n === 1 ? 'race' : 'races'}` : undefined, why: average === 'Last 5' ? 'Fewer than 3 of the last 5 races measured.' : 'Too few races measured for a season figure.' }
  }).sort((a, b) => (a.value ?? 99) - (b.value ?? 99))
  const missing = round && here.length ? board.filter(r => r.value == null) : []
  const ranges = board.some(r => r.range)
  const head = round ? `gap at this ${session === 'race' ? 'race' : 'qualifying'}${ranges ? ' · 80 % range' : ''}` : average === 'Last 5' ? 'average gap, last 5 races' : `${average.toLowerCase()} gap to the fastest`
  const notes: Note[] = [...(round && !here.length && event.status === 'error' ? [['This race', absent] as const] : []),
    ...(missing.length ? [['Not measured', missing.map(r => teamDisplayName(r.name, year) + (r.why && r.why !== absent ? ` (${r.why})` : '')).join(' · ') + '.'] as const] : []),
    ...(reasons.length ? [['At this race', reasons.map(x => x.text.join(' ')).join(' ')] as const] : [])]

  // the picture: the race's gaps, or the season's average, as bars
  const raceRows = event.status === 'ok' ? event.data?.rows.filter(r => r.gap_pct != null && (unit === 'Percent' || r.gap_s != null)).map(r => ({ team: r.team.name, value: unit === 'Percent' ? r.gap_pct! : r.gap_s! })) : undefined
  const bars = round ? raceRows ?? [] : seasonRows.flatMap(r => { const v = seasonValue(r); return v == null ? [] : [{ team: r.team.name, value: v }] })
  const picture = pacePicture({ title: `${session === 'race' ? 'Race pace' : 'One-lap pace'}, team by team`, year, rows: bars, show: v => fmtGap(v, unit),
    when: [round ? `${year} · Round ${round}` : `${year} season`, round && event.status === 'ok' && event.data ? event.data.event.name : session === 'race' ? 'Race pace' : 'Qualifying pace'],
    sub: [round ? 'Gap to the fastest car' : average === 'Last 5' ? 'Average gap over the last five races' : `${average} gap to the fastest car`, round || session !== 'race' ? view : `${view} · ${races.toLowerCase()}`],
    line: view === 'Car only' ? "An estimate, with the drivers' part taken out." : session === 'race' ? 'Fuel, tyres and traffic taken out; the quicker driver of each team.' : "Each team's quickest lap." })
  const table = round ? event.status === 'ok' && event.data ? sheet(event.data.rows, { Team: r => teamDisplayName(r.team.name, year), 'Gap (%)': r => r.gap_pct, 'Gap (s)': r => r.gap_s, '80 % range from (%)': r => r.lo80_pct, 'to (%)': r => r.hi80_pct }) : false
    : sheet(order.flatMap(id => seasonRows.find(r => r.team.id === id) ?? []), { Team: r => teamDisplayName(r.team.name, year), 'Races measured': measured, 'Mean gap (%)': r => r.mean_pct, 'Median gap (%)': r => r.median_pct,
      'Mean gap (s)': r => r.mean_s, 'Median gap (s)': r => r.median_s, 'Mean gap, rebased to 0 (%)': r => r.rebased_mean_pct, [`Average of the last 5 races (${unit === 'Percent' ? '%' : 's'})`]: r => last5.get(r.team.id) ?? null })

  return <>
    <CardKit share={picture} table={table}>{tools => <section className="card champ-full pace-board gap-4 grid grid-cols-[minmax(0,1fr)]">
      <header className="card-head pace-board-head [&&]:gap-x-6 [&&]:gap-y-4 flex-wrap [&&]:items-end"><div><p className="eyebrow">{round ? 'This race' : `${year} season`} · {noun} · each team against the fastest</p>
        <h2>{session === 'race' ? 'Race pace' : 'One-lap pace'}, team by team</h2></div>
        <div className={controls}>
          <label><span>View</span><Segments label="View" options={['Team pace', 'Car only'] as const} value={view} change={setView}/></label>
          <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
          {season.status === 'ok' && season.data.publication && <span className={paceChip} {...tip({ who: 'When a team is published', text: season.data.publication.rule })}>
            {season.data.publication.published_team_events} team {session === 'race' ? 'races' : 'sessions'} measured · {season.data.publication.teams_published} teams</span>}</div></header>
      {(round ? event : season).status === 'loading' || events.status === 'loading' ? <Loading shape="matrix"/> : events.status === 'error' ? <Empty>No {noun} pace measured for {year}.</Empty>
        : !board.length ? <Empty>{view === 'Car only' && session === 'qualifying' && year < 2008
          ? 'Not shown before 2008: the drivers’ skill on one lap is not known surely enough to take it out of the car’s pace.' : `No ${view === 'Car only' ? 'car-only ' : ''}${noun} pace to show for ${year}.`}</Empty>
        : <PaceBoard rows={board} events={events.data.events} unit={unit} year={year} codes={codes} selected={key} shows={shows} head={head} noun={noun}
          average={<div className={controls}>
            <label><span>Average</span><Segments label="Average" options={['Mean', 'Median', 'Last 5'] as const} value={average} change={setAverage} idle={one}/></label>
            <label><span>Scale</span><Segments label="Scale" options={['As measured', 'Rebased to 0'] as const} value={scale} change={setScale} idle={five}/></label>
            {session === 'race' && <label><span>Races</span><Segments label="Races" options={['All races', 'Common races'] as const} value={races} change={setRaces} idle={five}/></label>}</div>}
          colours={<div className={controls}><label><span>Colours show</span><Segments label="Colours show" options={['Gap to the fastest', 'Against their own average'] as const} value={shows} change={setShows}/></label></div>}/>}
      <Method m={session === 'race' ? (view === 'Car only' ? paceCarRace : paceTeamRace) : (view === 'Car only' ? paceCarQuali : paceTeamQuali)} lead={events.status === 'ok' && <BoardKey shows={shows} uncounted={events.data.events.some(e => e.rows.some(r => !r.counted && r.gap_pct != null))}/>} notes={notes}/>
      {tools}
    </section>}</CardKit>
    <div className="mt-(--section-gap)"><CarAndDrivers session={session} year={year} event={key}/></div>
  </>
}
