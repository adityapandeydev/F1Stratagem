import { UpdatedLine } from '../ui/Status'
import { Method } from '../ui/Method'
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
  const text = catalog.status === 'ok' ? catalog.data.measures.find(x => x.key === measure)?.text : undefined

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

  return <>
    <section className="card champ-full pace-board">
      <header className="card-head pace-board-head"><div><p className="eyebrow">{round ? 'This race' : `${year} season`} · {noun} · each team against the fastest</p>
        <h2>{session === 'race' ? 'Race pace' : 'One-lap pace'}, team by team</h2></div></header>
      <div className="pace-controls">
        <label><span>View</span><Segments label="View" options={['Team pace', 'Car only'] as const} value={view} change={setView}/></label>
        <label><span>Average</span><Segments label="Average" options={['Mean', 'Median', 'Last 5'] as const} value={average} change={setAverage}/></label>
        <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
        <label><span>Scale</span><Segments label="Scale" options={['As measured', 'Rebased to 0'] as const} value={scale} change={setScale}/></label>
        <label><span>Races</span><Segments label="Races" options={['All races', 'Common races'] as const} value={races} change={setRaces}/></label>
        {season.status === 'ok' && season.data.publication && <span className="pace-chip" title={season.data.publication.rule}>
          {season.data.publication.published_team_events} team {session === 'race' ? 'races' : 'sessions'} measured · {season.data.publication.teams_published} teams</span>}
      </div>
      {text?.what && <p className="pace-what">{text.what}</p>}
      <div className="pace-grid">
        <div className="pace-panel">
          {round
            ? <EventBars state={event} unit={unit} year={year} title={event.status === 'ok' && event.data ? `${shortName(event.data.event.name)} · gap to the fastest team` : 'Gap to the fastest team'}/>
            : <SeasonBars rows={seasonRows} value={seasonValue} unit={unit} year={year} loading={season.status === 'loading'} count={average === 'Last 5' ? r => last5n.get(r.team.id) ?? 0 : undefined}
              title={average === 'Last 5' ? `${year} · form: average gap over the last five races` : `${year} · ${average.toLowerCase()} gap to the fastest`}
              note={average === 'Last 5' ? 'teams with 3 or more of the last 5 measured' : races === 'Common races' ? 'common races' : 'all races measured'}/>}
        </div>
        <div className="pace-panel">
          {events.status === 'loading' ? <Loading/> : events.status === 'error' ? <Empty>No {noun} pace measured for {year}.</Empty>
            : <Matrix events={events.data.events} order={order} unit={unit} year={year} codes={codes} selected={key}
              mean={new Map(seasonRows.map(r => [r.team.id, seasonValue(r)]))} average={average}/>}
          {events.status === 'ok' && <RaceByRace events={events.data.events} order={order} unit={unit} year={year} codes={codes}/>}
        </div>
      </div>
    </section>
    <div className="pace-pair">
      <OrderShift m={m} year={year} asOf={key} races={races} />
      <CarOnly m={m} year={year} event={key} noun={noun} catalogText={catalog.status === 'ok' ? catalog.data.measures.find(x => x.key === m.car)?.text?.what : undefined}/>
    </div>
  </>
}

type EventState = ReturnType<typeof useApi<Awaited<ReturnType<typeof api.paceEvent>> | null>>

/** One race: each team's gap to the race's fastest team with its 80 % range. */
function EventBars({ state, unit, year, title }: { state: EventState; unit: Unit; year: number; title: string }) {
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error' || !state.data) return <><h3 className="pace-title">{title}</h3>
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
    <div className="pace-head"><h3 className="pace-title">{title}</h3><span>bars · 80 % range</span></div>
    <ol className="pace-bars">{[...rows].sort((a, b) => val(a) - val(b)).map((r, i) => {
      const lo = r.lo80_pct != null ? conv(r.lo80_pct) : null, hi = r.hi80_pct != null ? conv(r.hi80_pct) : null
      return <li key={r.team.id} className={'tint' + (r.counted ? '' : ' uncounted')} style={{ ...colour(r.team.name, year), '--i': i } as CSSProperties}
        title={`${teamDisplayName(r.team.name, year)}: ${fmtGap(val(r), unit)}${lo != null && hi != null ? ` (80 % range ${lo.toFixed(2)} to ${hi.toFixed(2)})` : ''}` +
          `${r.drivers.length ? ' · from ' + r.drivers.map(d => d.name).join(', ') : ''}${r.flags.length ? ' · ' + r.flags.join(', ') : ''}`}>
        <span className="pace-team"><i/>{teamDisplayName(r.team.name, year)}</span>
        <span className="pace-track">
          {val(r) > 0 ? <span className="pace-bar" style={{ width: `${val(r) / max * 100}%` }}/> : <span className="pace-dot"/>}
          {lo != null && hi != null && hi > lo && <span className="pace-range" style={{ left: `${Math.max(0, lo) / max * 100}%`, width: `${(hi - Math.max(0, lo)) / max * 100}%` }}/>}
        </span>
        <b>{val(r) === 0 ? 'Fastest' : fmtGap(val(r), unit)}</b>
      </li>
    })}</ol>
    {missing.length > 0 && <Method>Not measured: {missing.map(r => teamDisplayName(r.team.name, year) + (r.flags.length ? ` (${r.flags.join(', ')})` : '')).join(' · ')}</Method>}
    {state.data.reasons.length > 0 && <ul className="pace-reasons">{state.data.reasons.map((x, i) => <li key={i}>{x.text.join(' ')}</li>)}</ul>}
    <UpdatedLine version={state.data.card.version}/>
  </>
}

/** The whole season: each team's average gap. */
function SeasonBars({ rows, value, unit, year, title, note, loading, count }: { rows: PaceSeasonRow[]; value: (r: PaceSeasonRow) => number | null; unit: Unit
  year: number; title: string; note: string; loading: boolean; count?: (r: PaceSeasonRow) => number }) {
  const n = (r: PaceSeasonRow) => count ? count(r) : r.events_in_view
  if (loading) return <Loading/>
  const shown = rows.filter(r => value(r) != null).sort((a, b) => value(a)! - value(b)!)
  if (!shown.length) return <><h3 className="pace-title">{title}</h3><Empty>Not measured in {year}.</Empty></>
  const max = Math.max(...shown.map(r => value(r)!), .5)
  return <>
    <div className="pace-head"><h3 className="pace-title">{title}</h3><span>{note}</span></div>
    <ol className="pace-bars">{shown.map((r, i) => <li key={r.team.id} className="tint" style={{ ...colour(r.team.name, year), '--i': i } as CSSProperties}
      title={`${teamDisplayName(r.team.name, year)}: ${fmtGap(value(r)!, unit)} over ${n(r)} races`}>
      <span className="pace-team"><i/>{teamDisplayName(r.team.name, year)}</span>
      <span className="pace-track">{value(r)! > 0 ? <span className="pace-bar" style={{ width: `${value(r)! / max * 100}%` }}/> : <span className="pace-dot"/>}</span>
      <b>{value(r) === 0 ? 'Fastest' : fmtGap(value(r)!, unit)}<small>{n(r)} races</small></b>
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
    <div className="pace-head"><h3 className="pace-title">Season · every race at a glance</h3><HeatLegend better={false} worse="time lost"/></div>
    <div className="matrix-scroll"><table className="pace-matrix" style={{ '--cols': events.length } as CSSProperties}>
      <thead><tr><th/>{events.map(e => <th key={e.event.event_key} className={e.event.event_key === selected ? 'on' : undefined} title={e.event.name}>
        {codes.get(e.event.event_key) ?? 'R' + e.event.round}</th>)}<th>{average}</th></tr></thead>
      <tbody>{teams.map(t => <tr key={t.id} className="tint" style={colour(t.name, year)}>
        <th scope="row"><span className="pace-team"><i/>{teamDisplayName(t.name, year)}</span></th>
        {events.map(e => {
          const r = e.rows.find(x => x.team.id === t.id), v = cellValue(r, unit)
          return <td key={e.event.event_key} className={e.event.event_key === selected ? 'on' : undefined}>
            {v == null ? <span className="cell none v-hatch" title={`${shortName(e.event.name)}: ${r ? 'not counted' + (r.flags.length ? ' (' + r.flags.join(', ') + ')' : '') : 'not measured'}`}>–</span>
              : <span className={'cell v-tile' + (v <= lows.get(e.event.event_key)! ? ' best' : '')} style={shade(v, lows.get(e.event.event_key)!)} title={`${teamDisplayName(t.name, year)} · ${shortName(e.event.name)}: ${fmtGap(v, unit)}`}>
                {unit === 'Percent' ? v.toFixed(1) : v.toFixed(2)}</span>}
          </td>
        })}
        <td className="mean">{mean.get(t.id) != null ? (unit === 'Percent' ? mean.get(t.id)!.toFixed(2) : mean.get(t.id)!.toFixed(3)) : '–'}</td>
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
    <div className="pace-head"><h3 className="pace-title">Gap to the fastest, race by race</h3>
      <Segments label="Teams" options={['Top 4', 'All'] as const} value={which} change={setWhich}/></div>
    <svg className="pace-lines" viewBox={`0 0 ${Wd} ${Hd}`} role="img" aria-label="Gap to the fastest team at each race"
      onMouseLeave={() => setHover(null)}
      onMouseMove={e => { const b = e.currentTarget.getBoundingClientRect(); const px = (e.clientX - b.left) / b.width * Wd
        setHover(Math.max(0, Math.min(events.length - 1, Math.round((px - L) / ((Wd - L - R) / Math.max(1, events.length - 1)))))) }}>
      {ticks.map(t => <g key={t}><line x1={L} x2={Wd - R} y1={y(t)} y2={y(t)} className="grid"/>
        <text x={L - 6} y={y(t) + 3} textAnchor="end" className="axis">{unit === 'Percent' ? '+' + t.toFixed(1) + '%' : '+' + t.toFixed(2) + 's'}</text></g>)}
      {events.map((e, i) => (i % Math.ceil(events.length / 12) === 0) && <text key={e.event.event_key} x={x(i)} y={Hd - 6} textAnchor="middle" className="axis">
        {codes.get(e.event.event_key) ?? e.event.round}</text>)}
      {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={Hd - B} className="crosshair"/>}
      {teams.map(id => {
        const pts = events.map((e, i) => { const v = cellValue(e.rows.find(r => r.team.id === id), unit); return v == null ? null : [x(i), y(v)] as const })
        const path = pts.reduce((d, p, i) => p ? d + (i && pts[i - 1] ? ' L' : ' M') + p[0].toFixed(1) + ',' + p[1].toFixed(1) : d, '')
        const last = [...pts].reverse().find(p => p)
        if (last) ends.push({ id, y: last[1] })
        const c = teamColourByName(names.get(id) ?? '', year, 'dark')
        return <g key={id}><path d={path} fill="none" stroke={c} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
          {hover != null && pts[hover] && <circle cx={pts[hover]![0]} cy={pts[hover]![1]} r="4" fill={c} className="ring"/>}</g>
      })}
      {teams.length <= 4 && spread(ends).map(e => <text key={e.id} x={Wd - R + 8} y={e.y + 4} className="end-label">{teamDisplayName(names.get(e.id) ?? '', year)}</text>)}
    </svg>
    {hover != null && <div className="pace-tip">
      <strong>{shortName(events[hover].event.name)}</strong>
      {teams.map(id => ({ id, v: cellValue(events[hover].rows.find(r => r.team.id === id), unit) })).sort((a, b) => (a.v ?? 99) - (b.v ?? 99)).map(({ id, v }) =>
        <span key={id} className="tint" style={colour(names.get(id), year)}><i/>{teamDisplayName(names.get(id) ?? '', year)} {v == null ? '–' : fmtGap(v, unit)}</span>)}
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
  return <Card className="pace-shift" eyebrow="Team pace vs car only" title="How much the drivers moved the order" actions={<span className="pace-chip">{year}{asOf ? ' · to this race' : ''}</span>}>
    {team.status === 'loading' || car.status === 'loading' ? <Loading/>
      : !both.length ? <Empty>{car.status === 'error' || !right.length ? `No car-only figures for ${year}: the driver-removed view is published from 2021 (2020 in part).` : `No figures for ${year}.`}</Empty>
      : <svg viewBox={`0 0 ${Wd} ${top + lOrder.length * H}`} className="bump" role="img" aria-label="Team order against car-only order">
        <text x={150} y={14} textAnchor="end" className="axis">TEAM PACE</text><text x={Wd - 150} y={14} className="axis">CAR ONLY</text>
        {lOrder.map((id, i) => {
          const j = rOrder.indexOf(id), name = both[i].team.name, c = teamColourByName(name, year, 'dark')
          const y1 = top + i * H + H / 2, y2 = top + j * H + H / 2, moved = i - j
          return <g key={id}>
            <path d={`M170,${y1} C${Wd / 2},${y1} ${Wd / 2},${y2} ${Wd - 170},${y2}`} fill="none" stroke={c} strokeWidth={moved ? 2 : 1} opacity={moved ? .95 : .35}/>
            <circle cx={170} cy={y1} r="5" fill={c}/><circle cx={Wd - 170} cy={y2} r="5" fill={c}/>
            <text x={158} y={y1 + 4} textAnchor="end" className="bump-label">{i + 1} {teamDisplayName(name, year)}</text>
            <text x={Wd - 158} y={y2 + 4} className="bump-label">{j + 1} {teamDisplayName(name, year)}
              {moved !== 0 && <tspan className={moved > 0 ? 'up' : 'down'} dx="8">{moved > 0 ? '▲' : '▼'}{Math.abs(moved)}</tspan>}</text>
          </g>
        })}
      </svg>}
    <Method>Rising lines: the car is better than its drivers made it look. Falling: the drivers lifted it. Season means over {races === 'All races' ? 'every race measured' : 'the races every team was measured at'}.</Method>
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
  return <Card className="pace-car" eyebrow="Car only" title="The car with the driver taken out">
    <p className="pace-what">{catalogText ?? 'Every driver is measured against every teammate they have had, across seasons. That network separates what the driver adds from what the car gives, so cars can be compared as if the same driver sat in each.'}</p>
    <ol className="method-steps">
      <li><b>1</b><span><strong>Teammate network.</strong> Every driver pairing links every team to every other.</span></li>
      <li><b>2</b><span><strong>Leave one race out.</strong> A race's figure never uses that race's own driver estimate.</span></li>
      <li><b>3</b><span><strong>Dry and wet apart.</strong> A driver's wet skill is estimated on its own.</span></li>
      <li><b>*</b><span><strong>Rookies are marked.</strong> With few teammate races their split is less certain.</span></li>
    </ol>
    <h4 className="pace-sub">Biggest driver effects · {noun} · before {skills.status === 'ok' && skills.data ? shortName(skills.data.event.name) : year}</h4>
    {skills.status === 'loading' ? <Loading/> : !shown.length ? <Empty>No driver estimates for {year}.</Empty>
      : <ul className="effects">{shown.map(r => <li key={r.driver.id} className="tint" style={colour(r.team?.name, year)}
        title={`${r.driver.name}: ${r.skill_pct! < 0 ? 'quicker' : 'slower'} than the average driver by ${Math.abs(r.skill_pct!).toFixed(2)} % of lap time (±${(r.skill_sd_pct ?? 0).toFixed(2)}) · ${r.comparisons} teammate comparisons`}>
        <span className="pace-team"><i/>{r.driver.name}<small>{r.team ? teamDisplayName(r.team.name, year) : ""}</small></span>
        <span className="effect-track"><span className={'effect-bar ' + (r.skill_pct! < 0 ? 'good' : 'bad')}
          style={{ width: `${Math.abs(r.skill_pct!) / max * 50}%`, [r.skill_pct! < 0 ? 'left' : 'right']: '50%' } as CSSProperties}/></span>
        <b>{r.skill_pct! < 0 ? '−' : '+'}{Math.abs(r.skill_pct!).toFixed(2)} %</b>
      </li>)}</ul>}
    <Method>Lap time against the average driver; minus is quicker. The three quickest and the three slowest drivers measured.</Method>
    {skills.status === 'error' && <ErrorState message="The driver estimates could not be loaded." retry={() => location.reload()}/>}
  </Card>
}
