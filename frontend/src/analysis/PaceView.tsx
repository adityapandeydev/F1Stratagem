import { UpdatedLine } from '../ui/Status'
import { CardKit } from '../share/Tools'
import { pacePicture } from '../share/PacePicture'
import { sheet } from '../share/sheet'
import { Method } from '../ui/Method'
import { paceCarQuali, paceCarRace, paceSkill, paceSplit, paceTeamQuali, paceTeamRace } from '../methods/car'
import { useMemo, useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { HeatLegend } from './HeatLegend'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamColourByName, teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import type { PaceRow } from '../api/types/analysis-pace-event'
import type { PaceSeasonRow } from '../api/types/analysis-pace-season'
import { tip } from '../ui/tip'

const paceChip = 'px-3.5 py-1.75 ml-auto rounded-[99px] border border-line text-muted text-[12.5px] whitespace-nowrap'
const paceWhat = 'max-w-[110ch] text-muted text-[13.5px] leading-[1.55]'
const pacePanel = 'p-5 gap-3 rounded-[20px] border border-line grid content-start bg-surface min-w-0'
const paceHead = 'gap-3 flex justify-between items-center'
const paceBar = 'left-0 inset-y-0 rounded-l-none rounded-r-sm absolute bg-transparent bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_25%,transparent),var(--series))] origin-[left] animate-[bar-grow_.6s_ease-out_both]'
const paceDot = 'left-0 top-px size-2.5 rounded-[3px] absolute bg-(color:--series)'
const methodStepsLi = 'py-3 gap-3.5 border-t border-t-line flex text-[13.5px] text-muted'
const methodStepsB = 'size-6.5 rounded-circle border border-line flex-none grid items-center justify-items-center text-ink text-[12px]'

type Session = 'race' | 'qualifying'
type Unit = 'Percent' | 'Seconds'

const measures = (session: Session) => session === 'race'
  ? { team: 'team-race-pace', car: 'car-race-pace', skill: 'driver-race-skill' }
  : { team: 'team-qualifying-pace', car: 'car-qualifying-pace', skill: 'driver-qualifying-skill' }

const fmtGap = (v: number, unit: Unit) => v === 0 ? (unit === 'Percent' ? '0.00 %' : '0.000 s')
  : '+' + (unit === 'Percent' ? v.toFixed(2) + ' %' : v.toFixed(3) + ' s')

/** Race or qualifying pace for a season or one race: the race's gaps with their ranges (or the season average), every
 *  race at a glance, the gap race by race, how the drivers moved the order, and the car with the drivers taken out. */
export function PaceView({ session, year, round, codes }: { session: Session; year: number; round?: number; codes: Map<string, string> }) {
  const m = measures(session)
  const [view, setView] = useState<'Team pace' | 'Car only'>('Team pace')
  const [average, setAverage] = useState<'Mean' | 'Median' | 'Last 5'>('Mean')
  const [unit, setUnit] = useState<Unit>('Percent')
  const [scale, setScale] = useState<'As measured' | 'Rebased to 0'>('As measured')
  const [races, setRaces] = useState<'All races' | 'Common races'>('All races')
  const measure = view === 'Car only' ? m.car : m.team
  const key = round ? eventKey(year, round) : undefined
  const event = useApi(signal => key ? api.paceEvent(measure, key, undefined, signal) : Promise.resolve(null), [measure, key])
  const season = useApi(signal => api.paceSeason(measure, year, key, signal), [measure, year, key])
  const events = useApi(signal => api.paceSeasonEvents(measure, year, signal), [measure, year])
  const catalog = useApi(signal => api.catalog(signal), [])

  const seasonRows: PaceSeasonRow[] = season.status === 'ok'
    ? season.data.views.find(v => v.view === (races === 'All races' ? 'all events' : 'common events'))?.rows ?? [] : []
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
  const order = [...seasonRows].sort((a, b) => (seasonValue(a) ?? 99) - (seasonValue(b) ?? 99)).map(r => r.team.id)
  const noun = session === 'race' ? 'race' : 'qualifying'

  // the picture: the race's gaps, or the season's average, as bars
  const raceRows = event.status === 'ok' ? event.data?.rows.filter(r => r.gap_pct != null && (unit === 'Percent' || r.gap_s != null)).map(r => ({ team: r.team.name, value: unit === 'Percent' ? r.gap_pct! : r.gap_s! })) : undefined
  const bars = round ? raceRows ?? [] : seasonRows.flatMap(r => { const v = seasonValue(r); return v == null ? [] : [{ team: r.team.name, value: v }] })
  const picture = pacePicture({ title: `${session === 'race' ? 'Race pace' : 'One-lap pace'}, team by team`, year, rows: bars, show: v => fmtGap(v, unit),
    when: [round ? `${year} · Round ${round}` : `${year} season`, round && event.status === 'ok' && event.data ? event.data.event.name : session === 'race' ? 'Race pace' : 'Qualifying pace'],
    sub: [round ? 'Gap to the fastest car' : average === 'Last 5' ? 'Average gap over the last five races' : `${average} gap to the fastest car`, round ? view : `${view} · ${races.toLowerCase()}`],
    line: view === 'Car only' ? "An estimate, with the drivers' part taken out." : session === 'race' ? 'From clean laps, the quicker driver of each team.' : "Each team's quickest lap." })
  const table = round ? event.status === 'ok' && event.data ? sheet(event.data.rows, { Team: r => teamDisplayName(r.team.name, year), 'Gap (%)': r => r.gap_pct, 'Gap (s)': r => r.gap_s, '80 % range from (%)': r => r.lo80_pct, 'to (%)': r => r.hi80_pct }) : false
    : sheet(order.flatMap(id => seasonRows.find(r => r.team.id === id) ?? []), { Team: r => teamDisplayName(r.team.name, year), 'Races measured': r => r.events_in_view, 'Mean gap (%)': r => r.mean_pct, 'Median gap (%)': r => r.median_pct,
      'Mean gap (s)': r => r.mean_s, 'Median gap (s)': r => r.median_s, 'Mean gap, rebased to 0 (%)': r => r.rebased_mean_pct, [`Average of the last 5 races (${unit === 'Percent' ? '%' : 's'})`]: r => last5.get(r.team.id) ?? null })

  return <>
    <CardKit share={picture} table={table}>{tools => <section className="card champ-full pace-board gap-4.5 grid">
      <header className="card-head pace-board-head"><div><p className="eyebrow">{round ? 'This race' : `${year} season`} · {noun} · each team against the fastest</p>
        <h2>{session === 'race' ? 'Race pace' : 'One-lap pace'}, team by team</h2></div></header>
      <div className="pace-controls gap-x-4.5 gap-y-3 flex flex-wrap items-end">
        <label><span>View</span><Segments label="View" options={['Team pace', 'Car only'] as const} value={view} change={setView}/></label>
        <label><span>Average</span><Segments label="Average" options={['Mean', 'Median', 'Last 5'] as const} value={average} change={setAverage}/></label>
        <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
        <label><span>Scale</span><Segments label="Scale" options={['As measured', 'Rebased to 0'] as const} value={scale} change={setScale}/></label>
        <label><span>Races</span><Segments label="Races" options={['All races', 'Common races'] as const} value={races} change={setRaces}/></label>
        {season.status === 'ok' && season.data.publication && <span className={paceChip} {...tip({ who: 'When a team is published', text: season.data.publication.rule })}>
          {season.data.publication.published_team_events} team {session === 'race' ? 'races' : 'sessions'} measured · {season.data.publication.teams_published} teams</span>}
      </div>
      <div className="gap-5 grid grid-cols-[minmax(0,5fr)_minmax(0,8fr)] [&&]:upto-1180:grid-cols-[1fr]">
        <div className={pacePanel}>
          {round
            ? <EventBars state={event} unit={unit} year={year} title={event.status === 'ok' && event.data ? `${shortName(event.data.event.name)} · gap to the fastest team` : 'Gap to the fastest team'}/>
            : <SeasonBars rows={seasonRows} value={seasonValue} unit={unit} year={year} loading={season.status === 'loading'} count={average === 'Last 5' ? r => last5n.get(r.team.id) ?? 0 : undefined}
              title={average === 'Last 5' ? `${year} · form: average gap over the last five races` : `${year} · ${average.toLowerCase()} gap to the fastest`}
              note={average === 'Last 5' ? 'teams with 3 or more of the last 5 measured' : races === 'Common races' ? 'common races' : 'all races measured'}/>}
        </div>
        <div className={pacePanel}>
          {events.status === 'loading' ? <Loading shape="matrix"/> : events.status === 'error' ? <Empty>No {noun} pace measured for {year}.</Empty>
            : <Matrix events={events.data.events} order={order} unit={unit} year={year} codes={codes} selected={key}
              mean={new Map(seasonRows.map(r => [r.team.id, seasonValue(r)]))} average={average}/>}
          {events.status === 'ok' && <RaceByRace events={events.data.events} order={order} unit={unit} year={year} codes={codes}/>}
        </div>
      </div>
      <Method m={session === 'race' ? (view === 'Car only' ? paceCarRace : paceTeamRace) : (view === 'Car only' ? paceCarQuali : paceTeamQuali)}/>
      {tools}
    </section>}</CardKit>
    <div className="pace-pair mt-(--section-gap)">
      <OrderShift m={m} year={year} asOf={key} races={races} />
      <CarOnly m={m} year={year} event={key} noun={noun} catalogText={catalog.status === 'ok' ? catalog.data.measures.find(x => x.key === m.car)?.text?.what : undefined}/>
    </div>
  </>
}

type EventState = ReturnType<typeof useApi<Awaited<ReturnType<typeof api.paceEvent>> | null>>

/** One race: each team's gap to the race's fastest team with its 80 % range. */
function EventBars({ state, unit, year, title }: { state: EventState; unit: Unit; year: number; title: string }) {
  if (state.status === 'loading') return <Loading shape="bars"/>
  if (state.status === 'error' || !state.data) return <><h3 className="text-[17px] font-bold">{title}</h3>
    <Empty>{state.status === 'error' && state.error.status === 404 ? 'Not measured at this race.' : 'The figures could not be loaded.'}</Empty></>
  const rows = state.data.rows.filter(r => r.gap_pct != null)
  // seconds per percent of lap time at this race, for the ranges in seconds
  const ratios = rows.filter(r => r.gap_pct! > 0 && r.gap_s != null).map(r => r.gap_s! / r.gap_pct!)
  const perPct = ratios.length ? ratios.sort((a, b) => a - b)[Math.floor(ratios.length / 2)] : 0
  const val = (r: PaceRow) => unit === 'Percent' ? r.gap_pct! : r.gap_s ?? r.gap_pct! * perPct
  const conv = (pct: number) => unit === 'Percent' ? pct : pct * perPct
  const max = Math.max(...rows.map(r => Math.max(val(r), conv(r.hi80_pct ?? 0))), unit === 'Percent' ? .5 : .5)
  const missing = state.data.rows.filter(r => r.gap_pct == null)
  return <>
    <div className={`pace-head ${paceHead}`}><h3 className="text-[17px] font-bold">{title}</h3><span className="text-muted text-[12px]">bars · 80 % range</span></div>
    <ol className="gap-1 grid">{[...rows].sort((a, b) => val(a) - val(b)).map((r, i) => {
      const lo = r.lo80_pct != null ? conv(r.lo80_pct) : null, hi = r.hi80_pct != null ? conv(r.hi80_pct) : null
      return <li key={r.team.id} className={'tint px-1 py-2.25 gap-3 grid grid-cols-[130px_1fr_92px] items-center text-[13.5px] animate-[standing-enter_.45s_calc(var(--i)_*_35ms)_both] [&.uncounted]:opacity-55' + (r.counted ? '' : ' uncounted')} style={{ ...colour(r.team.name, year), '--i': i } as CSSProperties}
        {...tip({ who: teamDisplayName(r.team.name, year), side: r.flags.join(', ') || undefined, big: val(r) === 0 ? 'Fastest' : fmtGap(val(r), unit), say: val(r) === 0 ? 'the quickest team' : 'to the quickest team',
          range: lo != null && hi != null ? { at: val(r), lo, hi } : undefined, foot: [lo != null && hi != null && `80 % range: ${lo.toFixed(2)} to ${hi.toFixed(2)}`, r.drivers.length && `from ${r.drivers.map(d => d.name).join(', ')}`].filter(Boolean).join(' · ') })}>
        <span className="pace-team"><i/>{teamDisplayName(r.team.name, year)}</span>
        <span className="relative h-3">
          {val(r) > 0 ? <span className={paceBar} style={{ width: `${val(r) / max * 100}%` }}/> : <span className={paceDot}/>}
          {lo != null && hi != null && hi > lo && <span className="top-1.25 absolute h-0.5 bg-ink opacity-75 after:right-0 after:-top-1 after:absolute after:h-2.5 after:bg-ink after:content-[''] after:w-0.5 before:left-0 before:-top-1 before:absolute before:h-2.5 before:bg-ink before:content-[''] before:w-0.5" style={{ left: `${Math.max(0, lo) / max * 100}%`, width: `${(hi - Math.max(0, lo)) / max * 100}%` }}/>}
        </span>
        <b className="text-right tabular-nums">{val(r) === 0 ? 'Fastest' : fmtGap(val(r), unit)}</b>
      </li>
    })}</ol>
    {missing.length > 0 && <Method notes={[['Not measured', missing.map(r => teamDisplayName(r.team.name, year) + (r.flags.length ? ` (${r.flags.join(', ')})` : '')).join(' · ') + '.']]}/>}
    {state.data.reasons.length > 0 && <ul className="gap-1 grid text-muted text-[12px]">{state.data.reasons.map((x, i) => <li className="before:content-['·_']" key={i}>{x.text.join(' ')}</li>)}</ul>}
    <UpdatedLine version={state.data.card.version}/>
  </>
}

/** The whole season: each team's average gap. */
function SeasonBars({ rows, value, unit, year, title, note, loading, count }: { rows: PaceSeasonRow[]; value: (r: PaceSeasonRow) => number | null; unit: Unit
  year: number; title: string; note: string; loading: boolean; count?: (r: PaceSeasonRow) => number }) {
  const n = (r: PaceSeasonRow) => count ? count(r) : r.events_in_view
  if (loading) return <Loading shape="bars"/>
  const shown = rows.filter(r => value(r) != null).sort((a, b) => value(a)! - value(b)!)
  if (!shown.length) return <><h3 className="text-[17px] font-bold">{title}</h3><Empty>Not measured in {year}.</Empty></>
  const max = Math.max(...shown.map(r => value(r)!), .5)
  return <>
    <div className={`pace-head ${paceHead}`}><h3 className="text-[17px] font-bold">{title}</h3><span className="text-muted text-[12px]">{note}</span></div>
    <ol className="gap-1 grid">{shown.map((r, i) => <li key={r.team.id} className="tint px-1 py-2.25 gap-3 grid grid-cols-[130px_1fr_92px] items-center text-[13.5px] animate-[standing-enter_.45s_calc(var(--i)_*_35ms)_both]" style={{ ...colour(r.team.name, year), '--i': i } as CSSProperties}
      {...tip({ who: teamDisplayName(r.team.name, year), side: `${n(r)} races`, big: value(r) === 0 ? 'Fastest' : fmtGap(value(r)!, unit), say: value(r) === 0 ? 'the quickest team' : 'to the quickest team' })}>
      <span className="pace-team"><i/>{teamDisplayName(r.team.name, year)}</span>
      <span className="relative h-3">{value(r)! > 0 ? <span className={paceBar} style={{ width: `${value(r)! / max * 100}%` }}/> : <span className={paceDot}/>}</span>
      <b className="text-right tabular-nums">{value(r) === 0 ? 'Fastest' : fmtGap(value(r)!, unit)}<small className="block text-muted text-[10.5px] font-medium">{n(r)} races</small></b>
    </li>)}</ol>
  </>
}

type SeasonEvents = Awaited<ReturnType<typeof api.paceSeasonEvents>>['events']

const cellValue = (r: PaceRow | undefined, unit: Unit) => r && r.gap_pct != null ? (unit === 'Percent' ? r.gap_pct : r.gap_s) : null

/** Every race at a glance: one row per team, one cell per race, lighter = closer to the fastest team. */
function Matrix({ events, order, unit, year, codes, selected, mean, average }: { events: SeasonEvents; order: string[]; unit: Unit; year: number
  codes: Map<string, string>; selected?: string; mean: Map<string, number | null>; average: string }) {
  const teams = useMemo(() => {
    const names = new Map<string, string>()
    for (const e of events) for (const r of e.rows) names.set(r.team.id, r.team.name)
    const ids = [...names.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
    return ids.map(id => ({ id, name: names.get(id)! }))
  }, [events, order])
  // the one colour rule: rose = time lost to the race's fastest team (stronger = more), the fastest outlined in purple
  const all = events.flatMap(e => e.rows.map(r => cellValue(r, unit))).filter((v): v is number => v != null)
  const top = Math.max(...all, unit === 'Percent' ? 1 : .8) * .85
  const lows = new Map(events.map(e => [e.event.event_key, Math.min(...e.rows.map(r => cellValue(r, unit)).filter((v): v is number => v != null))]))
  const shade = (v: number, low: number) => ({ '--h': Math.min(1, Math.max(0, v - low) / top) } as CSSProperties)
  return <>
    <div className={`pace-head ${paceHead}`}><h3 className="text-[17px] font-bold">Season · every race at a glance</h3><HeatLegend better={false} worse="time lost"/></div>
    <div className="overflow-x-auto"><table className="pace-matrix [border-spacing:2px] tabular-nums" style={{ '--cols': events.length } as CSSProperties}>
      <thead><tr><th/>{events.map(e => <th key={e.event.event_key} className={e.event.event_key === selected ? 'on' : undefined} {...tip(e.event.name)}>
        {codes.get(e.event.event_key) ?? 'R' + e.event.round}</th>)}<th>{average}</th></tr></thead>
      <tbody>{teams.map(t => <tr key={t.id} className="tint" style={colour(t.name, year)}>
        <th className="pl-2 py-0 border-t-0 h-12.5" scope="row"><span className="pace-team"><i/>{teamDisplayName(t.name, year)}</span></th>
        {events.map(e => {
          const r = e.rows.find(x => x.team.id === t.id), v = cellValue(r, unit)
          return <td key={e.event.event_key} className={`p-0 border-t-0 ${e.event.event_key === selected ? 'on' : undefined}`}>
            {v == null ? <span className="cell none v-hatch m-px rounded-sm grid items-center justify-items-center min-w-5.75 h-6 font-semibold [.on_&]:[outline:1.5px_solid_var(--text)] [.on_&]:outline-offset-1" {...tip({ who: r ? 'Not counted' : 'Not measured', side: shortName(e.event.name), why: r ? r.flags.join(', ') || 'This race is left out of the season figure.' : 'No figure for this team at this race.' })}>–</span>
              : <span className={'cell v-tile m-px rounded-sm grid items-center justify-items-center min-w-5.75 h-6 font-semibold bg-[color-mix(in_srgb,var(--worse)_calc(8%_+_var(--h)_*_46%),var(--surface-2))] text-ink [.on_&]:[outline:1.5px_solid_var(--text)] [.on_&]:outline-offset-1 [&.best]:bg-surface-2 [&.best]:text-(color:--fastest) [&.best]:[box-shadow:inset_0_0_0_1.5px_var(--fastest)]' + (v <= lows.get(e.event.event_key)! ? ' best' : '')} style={shade(v, lows.get(e.event.event_key)!)} {...tip({ who: teamDisplayName(t.name, year), side: shortName(e.event.name), big: fmtGap(v, unit), say: 'to the quickest team' })}>
                {unit === 'Percent' ? v.toFixed(1) : v.toFixed(2)}</span>}
          </td>
        })}
        <td className="pr-0 pl-1.25 py-0 border-t-0 font-bold text-[12px]">{mean.get(t.id) != null ? (unit === 'Percent' ? mean.get(t.id)!.toFixed(2) : mean.get(t.id)!.toFixed(3)) : '–'}</td>
      </tr>)}</tbody>
    </table></div>
  </>
}

/** The gap to each race's fastest team, race by race (the four quickest teams, or all). */
function RaceByRace({ events, order, unit, year, codes }: { events: SeasonEvents; order: string[]; unit: Unit; year: number; codes: Map<string, string> }) {
  const [which, setWhich] = useState<'Top 4' | 'All'>('Top 4')
  const [hover, setHover] = useState<number | null>(null)
  const teams = (which === 'Top 4' ? order.slice(0, 4) : order)
  const names = new Map(events.flatMap(e => e.rows.map(r => [r.team.id, r.team.name] as const)))
  const Wd = 760, Hd = 210, L = 44, R = 96, T = 12, B = 26
  const vals = events.flatMap(e => e.rows.filter(r => teams.includes(r.team.id)).map(r => cellValue(r, unit))).filter((v): v is number => v != null)
  const ymax = Math.max(...vals, unit === 'Percent' ? .5 : .4)
  const x = (i: number) => L + (events.length < 2 ? 0 : i * (Wd - L - R) / (events.length - 1))
  const y = (v: number) => T + v / ymax * (Hd - T - B)
  const ticks = [0, ymax / 2, ymax]
  const ends: { id: string; y: number }[] = []
  return <>
    <div className={`pace-head ${paceHead}`}><h3 className="text-[17px] font-bold">Gap to the fastest, race by race</h3>
      <Segments label="Teams" options={['Top 4', 'All'] as const} value={which} change={setWhich}/></div>
    <svg className="pace-lines overflow-visible w-full h-auto" viewBox={`0 0 ${Wd} ${Hd}`} role="img" aria-label="Gap to the fastest team at each race"
      onMouseLeave={() => setHover(null)}
      onMouseMove={e => { const b = e.currentTarget.getBoundingClientRect(); const px = (e.clientX - b.left) / b.width * Wd
        setHover(Math.max(0, Math.min(events.length - 1, Math.round((px - L) / ((Wd - L - R) / Math.max(1, events.length - 1)))))) }}>
      {ticks.map(t => <g key={t}><line x1={L} x2={Wd - R} y1={y(t)} y2={y(t)} className="grid"/>
        <text x={L - 6} y={y(t) + 3} textAnchor="end" className="axis">{unit === 'Percent' ? '+' + t.toFixed(1) + '%' : '+' + t.toFixed(2) + 's'}</text></g>)}
      {events.map((e, i) => (i % Math.ceil(events.length / 12) === 0) && <text key={e.event.event_key} x={x(i)} y={Hd - 6} textAnchor="middle" className="axis">
        {codes.get(e.event.event_key) ?? e.event.round}</text>)}
      {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={Hd - B} className="stroke-muted [stroke-dasharray:3_3]"/>}
      {teams.map(id => {
        const pts = events.map((e, i) => { const v = cellValue(e.rows.find(r => r.team.id === id), unit); return v == null ? null : [x(i), y(v)] as const })
        const path = pts.reduce((d, p, i) => p ? d + (i && pts[i - 1] ? ' L' : ' M') + p[0].toFixed(1) + ',' + p[1].toFixed(1) : d, '')
        const last = [...pts].reverse().find(p => p)
        if (last) ends.push({ id, y: last[1] })
        const c = teamColourByName(names.get(id) ?? '', year, 'dark')
        return <g key={id}><path d={path} fill="none" stroke={c} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
          {hover != null && pts[hover] && <circle cx={pts[hover]![0]} cy={pts[hover]![1]} r="4" fill={c} className="ring stroke-surface stroke-2"/>}</g>
      })}
      {teams.length <= 4 && spread(ends).map(e => <text key={e.id} x={Wd - R + 8} y={e.y + 4} className="fill-ink text-[11px] font-semibold">{teamDisplayName(names.get(e.id) ?? '', year)}</text>)}
    </svg>
    {hover != null && <div className="pace-tip gap-x-3.5 gap-y-1.5 flex flex-wrap text-[12px] text-muted">
      <strong className="text-ink">{shortName(events[hover].event.name)}</strong>
      {teams.map(id => ({ id, v: cellValue(events[hover].rows.find(r => r.team.id === id), unit) })).sort((a, b) => (a.v ?? 99) - (b.v ?? 99)).map(({ id, v }) =>
        <span key={id} className="tint" style={colour(names.get(id), year)}><i className="size-2 rounded-[2px] bg-[color:var(--k,var(--series))]"/>{teamDisplayName(names.get(id) ?? '', year)} {v == null ? '–' : fmtGap(v, unit)}</span>)}
    </div>}
    {teams.length > 4 && <p className="pace-legend">{teams.map(id => <span key={id} className="tint" style={colour(names.get(id), year)}><i/>{teamDisplayName(names.get(id) ?? '', year)}</span>)}</p>}
  </>
}

/** End labels pushed apart so they never overlap. */
function spread(ends: { id: string; y: number }[]) {
  const out = [...ends].sort((a, b) => a.y - b.y).map(e => ({ ...e }))
  for (let i = 1; i < out.length; i++) if (out[i].y - out[i - 1].y < 13) out[i].y = out[i - 1].y + 13
  return out
}

/** Team pace against car only for the season: lines rise where the car is better than its drivers made it look. */
function OrderShift({ m, year, asOf, races }: { m: ReturnType<typeof measures>; year: number; asOf?: string; races: string }) {
  const team = useApi(signal => api.paceSeason(m.team, year, asOf, signal), [m.team, year, asOf])
  const car = useApi(signal => api.paceSeason(m.car, year, asOf, signal), [m.car, year, asOf])
  const pick = (s: typeof team) => s.status === 'ok' ? s.data.views.find(v => v.view === (races === 'All races' ? 'all events' : 'common events'))?.rows ?? [] : []
  const rank = (rows: PaceSeasonRow[]) => rows.filter(r => r.mean_pct != null).sort((a, b) => a.mean_pct! - b.mean_pct!)
  const left = rank(pick(team)), right = rank(pick(car))
  const both = left.filter(r => right.some(x => x.team.id === r.team.id))
  const lOrder = both.map(r => r.team.id), rOrder = right.filter(r => lOrder.includes(r.team.id)).map(r => r.team.id)
  const H = 44, Wd = 560, top = 30
  return <Card className="pace-shift" eyebrow="Team pace vs car only" title="How much the drivers moved the order" table={sheet(both, { Team: r => teamDisplayName(r.team.name, year), 'Place, team pace': r => lOrder.indexOf(r.team.id) + 1, 'Place, car only': r => rOrder.indexOf(r.team.id) + 1, 'Team pace (%)': r => r.mean_pct, 'Car only (%)': r => right.find(x => x.team.id === r.team.id)?.mean_pct })} actions={<span className={paceChip}>{year}{asOf ? ' · to this race' : ''}</span>}>
    {team.status === 'loading' || car.status === 'loading' ? <Loading shape="lines"/>
      : !both.length ? <Empty>{car.status === 'error' || !right.length ? `No car-only figures for ${year}: the driver-removed view is published from 2021 (2020 in part).` : `No figures for ${year}.`}</Empty>
      : <svg viewBox={`0 0 ${Wd} ${top + lOrder.length * H}`} className="bump w-full h-auto" role="img" aria-label="Team order against car-only order">
        <text x={150} y={14} textAnchor="end" className="axis">TEAM PACE</text><text x={Wd - 150} y={14} className="axis">CAR ONLY</text>
        {lOrder.map((id, i) => {
          const j = rOrder.indexOf(id), name = both[i].team.name, c = teamColourByName(name, year, 'dark')
          const y1 = top + i * H + H / 2, y2 = top + j * H + H / 2, moved = i - j
          return <g key={id} {...tip({ who: teamDisplayName(name, year), side: moved ? `${Math.abs(moved)} ${Math.abs(moved) === 1 ? 'place' : 'places'} ${moved > 0 ? 'higher' : 'lower'} without the drivers` : 'the same place', steps: [[`P${i + 1}`, 'team pace'], [`P${j + 1}`, 'car only']], tone: c })}>
            <path d={`M170,${y1} C${Wd / 2},${y1} ${Wd / 2},${y2} ${Wd - 170},${y2}`} fill="none" stroke={c} strokeWidth={moved ? 2 : 1} opacity={moved ? .95 : .35}/>
            <circle cx={170} cy={y1} r="5" fill={c}/><circle cx={Wd - 170} cy={y2} r="5" fill={c}/>
            <text x={158} y={y1 + 4} textAnchor="end" className="bump-label">{i + 1} {teamDisplayName(name, year)}</text>
            <text x={Wd - 158} y={y2 + 4} className="bump-label">{j + 1} {teamDisplayName(name, year)}
              {moved !== 0 && <tspan className={`[&.up]:fill-better [&.up]:text-[11px] [&.down]:text-[11px] [&&]:[&.down]:fill-worse ${moved > 0 ? 'up' : 'down'}`} dx="8">{moved > 0 ? '▲' : '▼'}{Math.abs(moved)}</tspan>}</text>
          </g>
        })}
      </svg>}
    <Method m={paceSplit} c={{ all: races === 'All races' }}/>
  </Card>
}

/** The car with the driver taken out: how it is measured, and the biggest driver effects. */
function CarOnly({ m, year, event, noun, catalogText }: { m: ReturnType<typeof measures>; year: number; event?: string; noun: string; catalogText?: string }) {
  const events = useApi(signal => api.paceSeasonEvents(m.team, year, signal), [m.team, year])
  // the skills before the race picked, else before the season's latest measured race
  const latest = events.status === 'ok' ? events.data.events.at(-1)?.event.event_key : undefined
  const at = event ?? latest
  const skills = useApi(signal => at ? api.skillsEvent(m.skill, at, signal) : Promise.resolve(null), [m.skill, at])
  const rows = skills.status === 'ok' && skills.data ? skills.data.rows.filter(r => r.seen && r.skill_pct != null) : []
  const sorted = [...rows].sort((a, b) => a.skill_pct! - b.skill_pct!)
  const shown = sorted.length > 6 ? [...sorted.slice(0, 3), ...sorted.slice(-3)] : sorted
  const max = Math.max(...shown.map(r => Math.abs(r.skill_pct!)), .1)
  return <Card className="pace-car" eyebrow="Car only" title="The car with the driver taken out" table={sheet(sorted, { Driver: r => r.driver.name, Team: r => r.team && teamDisplayName(r.team.name, year), 'Against the average driver (%)': r => r.skill_pct, 'Give or take, one standard error (%)': r => r.skill_sd_pct, 'Comparisons with teammates': r => r.comparisons })}>
    <p className={paceWhat}>{catalogText ?? 'Every driver is measured against every teammate they have had, across seasons. That network separates what the driver adds from what the car gives, so cars can be compared as if the same driver sat in each.'}</p>
    <ol className="mt-1.5 mb-4 gap-0 grid">
      <li className={methodStepsLi}><b className={methodStepsB}>1</b><span><strong className="text-ink">Teammate network.</strong> Every driver pairing links every team to every other.</span></li>
      <li className={methodStepsLi}><b className={methodStepsB}>2</b><span><strong className="text-ink">Leave one race out.</strong> A race's figure never uses that race's own driver estimate.</span></li>
      <li className={methodStepsLi}><b className={methodStepsB}>3</b><span><strong className="text-ink">Dry and wet apart.</strong> A driver's wet skill is estimated on its own.</span></li>
      <li className={methodStepsLi}><b className={methodStepsB}>*</b><span><strong className="text-ink">Rookies are marked.</strong> With few teammate races their split is less certain.</span></li>
    </ol>
    <h4 className="mt-1 mb-2 text-muted text-[11px] font-bold tracking-[.14em] uppercase">Biggest driver effects · {noun} · before {skills.status === 'ok' && skills.data ? shortName(skills.data.event.name) : year}</h4>
    {skills.status === 'loading' ? <Loading shape="bars" rows={6}/> : !shown.length ? <Empty>No driver estimates for {year}.</Empty>
      : <ul className="gap-0.5 grid">{shown.map(r => <li key={r.driver.id} className="tint py-2 gap-3 grid grid-cols-[minmax(0,1.4fr)_1fr_70px] items-center text-[13.5px]" style={colour(r.team?.name, year)}
        {...tip({ who: r.driver.name, side: `${r.comparisons} comparisons`, big: `${Math.abs(r.skill_pct!).toFixed(2)} %`, say: `of lap time ${r.skill_pct! < 0 ? 'quicker' : 'slower'} than the average driver`, foot: `give or take ${(r.skill_sd_pct ?? 0).toFixed(2)} %` })}>
        <span className="pace-team"><i/>{r.driver.name}<small>{r.team ? teamDisplayName(r.team.name, year) : ""}</small></span>
        <span className="rounded-sm relative h-2 bg-line after:left-[50%] after:-inset-y-0.75 after:absolute after:bg-muted after:content-[''] after:w-px"><span className={'inset-y-0 rounded-sm absolute [&.good]:text-(color:--personal) [&.good]:bg-better [&&]:[&.bad]:text-error [&&]:[&.bad]:bg-worse ' + (r.skill_pct! < 0 ? 'good' : 'bad')}
          style={{ width: `${Math.abs(r.skill_pct!) / max * 50}%`, [r.skill_pct! < 0 ? 'left' : 'right']: '50%' } as CSSProperties}/></span>
        <b className="text-right tabular-nums">{r.skill_pct! < 0 ? '−' : '+'}{Math.abs(r.skill_pct!).toFixed(2)} %</b>
      </li>)}</ul>}
    <Method m={paceSkill}/>
    {skills.status === 'error' && <ErrorState message="The driver estimates could not be loaded." retry={() => location.reload()}/>}
  </Card>
}
