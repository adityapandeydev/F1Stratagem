import { useMemo, useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { pitStops } from '../methods/race'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { useWidth } from '../ui/width'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import type { CarStops, EventPitStops, PitStop } from '../api/types/event-pit-stops'
import { TONES } from './LapTape'
import { Tile } from './Tile'
import { Tyre, TYRE_CODES, TYRE_NAMES, count } from './Tyre'
import { everyStopTable } from './tables'
import { seconds as s1 } from './Undercuts'
import { tip } from '../ui/tip'

const CONDITIONS: Record<string, string> = { green: 'Green flag', vsc: 'Virtual safety car', sc: 'Safety car', red: 'Red flag' }
const TILE_TONES: Record<string, string> = { green: 'var(--better)', vsc: 'var(--vsc)', sc: 'var(--sc)' }
/** This many seconds from the middle stop give the full colour. */
const FULL = 5
const tyre = (c: string | null) => 'c-' + (c && c in TYRE_CODES ? c.toLowerCase() : 'unknown')
const name = (c: string | null) => c ? (TYRE_NAMES[c] ?? c).toLowerCase() : 'not known'
/** Why a stop took long, or is left out of the typical cost. */
const why = (p: PitStop) => p.penalty ? 'penalty served' : p.long ? 'repair or problem' : ''
const apart = (p: PitStop) => p.long || p.penalty
const about = (p: PitStop) => ({ who: p.driver.code, side: `stop ${p.stop}, lap ${p.lap}`, big: p.pit_lane_s == null ? undefined : s1(p.pit_lane_s), say: p.pit_lane_s == null ? undefined : 'in the pit lane',
  rows: [['Tyres', `${name(p.compound_from)} to ${name(p.compound_to)}${p.fresh_tyre === false ? ', a used set' : ''}`], ['Lost by the stop', p.loss_s == null ? '–' : s1(p.loss_s)], ['Track', CONDITIONS[p.condition] ?? p.condition]] as [string, string][],
  foot: why(p) || (p.loss_s == null ? p.note : '') || undefined })
const heat = (v: number, middle: number): CSSProperties => { const by = Math.max(-1, Math.min(1, (v - middle) / FULL * (v < middle ? 2.5 : 1)))
  return { background: `color-mix(in srgb, var(${by < 0 ? '--better' : '--worse'}) ${Math.round(12 + Math.abs(by) * 42)}%, var(--surface-2))` } }

/** One race's pit stops: what a stop cost, all of them on one line of time, then car by car. */
export function RacePitStops({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.pitStops(eventKey(year, round), session, signal), [year, round, session])
  const [order, setOrder] = useState<'Finishing order' | 'Quickest first'>('Finishing order')
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  const d = state.status === 'ok' ? state.data : null
  return <Card className={`champ-full ${TONES}`} eyebrow={`Pit stops${d ? ` · ${count(d.stops.length, 'stop')}` : ''}`} title="Every stop" table={d ? everyStopTable(d) : undefined}
    actions={d && <>{view === 'Chart' && <Segments label="Order" options={['Finishing order', 'Quickest first'] as const} value={order} change={setOrder}/>}<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/></>}>
    {state.status === 'loading' ? <Loading shape="table" rows={20}/>
      : !d ? <Empty>{year < 2018 ? 'Pit stops are measured from 2018, when full lap data starts.'
        : state.status === 'error' && state.error.status === 404 ? 'No pit stops in this session.' : 'The pit stops could not be loaded.'}</Empty>
      : <><Costs d={d}/>{view === 'Table' ? <Table d={d} year={year}/> : <><Times d={d} year={year}/><Cars d={d} year={year} quickest={order === 'Quickest first'}/></>}</>}
    <Method m={pitStops} c={{ full: FULL }} lead={view === 'Chart' && d ? 'Point at a stop for the tyres before and after and the time it lost.' : undefined}/>
  </Card>
}

/** What a stop cost by the state of the track, and the longest one. */
function Costs({ d }: { d: EventPitStops }) {
  const longest = d.stops.filter(p => p.pit_lane_s != null).sort((a, b) => b.pit_lane_s! - a.pit_lane_s!)[0]
  return <div className="mb-6 gap-3 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] upto-560:grid-cols-2">
    {d.medians.map(m => <Tile key={m.condition} label={CONDITIONS[m.condition] ?? m.condition} tone={TILE_TONES[m.condition] ?? 'var(--blue)'} big={m.loss_s == null ? '–' : m.loss_s.toFixed(1)} unit={m.loss_s == null ? undefined : 's'}
      say={`lost by a stop · ${count(m.stops, 'stop')}`} about={m.loss_s == null ? { who: CONDITIONS[m.condition] ?? m.condition, why: `${m.priced || 'None'} of the ${count(m.stops, 'stop')} can be compared with cars that stayed out: too few for a figure. The table says why, stop by stop.` }
        : { who: 'A typical stop', rows: [['Lost', s1(m.loss_s)], ['In the pit lane', m.pit_lane_s == null ? '–' : s1(m.pit_lane_s)]], foot: `the middle of ${count(m.priced, 'measured stop')}` }}/>)}
    {longest && <Tile label="Longest" tone="var(--worse)" big={longest.pit_lane_s!.toFixed(1)} unit="s" say={`${longest.driver.code}, lap ${longest.lap}${why(longest) ? `: ${why(longest)}` : ' in the pit lane'}`}/>}
  </div>
}

const heading = 'mb-2 text-[14px] font-bold [&_span]:ml-2 [&_span]:text-muted [&_span]:text-[12.5px] [&_span]:font-normal'

/** Every stop as a dot on one line of seconds, stacked where they are alike; long stops and those with a penalty beside it. */
function Times({ d, year }: { d: EventPitStops; year: number }) {
  const [el, W] = useWidth<SVGSVGElement>(300, 1300)
  const line = useMemo(() => d.stops.filter(p => p.pit_lane_s != null && !apart(p)).sort((a, b) => a.pit_lane_s! - b.pit_lane_s!), [d])
  const beside = d.stops.filter(p => p.pit_lane_s != null && apart(p)), r = W < 480 ? 6 : 8
  if (!line.length && !beside.length) return <Empty>No time in the pit lane was measured here.</Empty>
  const lo = line[0]?.pit_lane_s ?? 0, hi = Math.max(line.at(-1)?.pit_lane_s ?? 1, lo + 2), pad = r + 6
  const x = (s: number) => pad + (s - lo) / (hi - lo) * (W - 2 * pad), used: { k: number; x: number }[] = []
  const dots = line.map(p => { const at = x(p.pit_lane_s!); let k = 0; while (used.some(u => u.k === k && Math.abs(u.x - at) < 2 * r + 5)) k++; used.push({ k, x: at }); return { p, at, k } })
  const high = Math.max(0, ...used.map(u => u.k)), base = (high + 1) * (2 * r + 4) + 8, step = hi - lo > 12 ? 5 : hi - lo > 5 || W < 480 ? 2 : 1
  const ticks = Array.from({ length: Math.ceil((hi - lo) / step) + 1 }, (_, i) => (Math.ceil(lo / step) + i) * step).filter(s => s <= hi && x(s) > (W < 480 ? 158 : 170))
  return <section className="mb-6"><h3 className={heading}>Time in the pit lane <span>one dot a stop; the ring is the tyre fitted</span></h3>
    <div className={`gap-6 grid items-end ${beside.length ? 'grid-cols-[minmax(0,1fr)_auto] upto-900:grid-cols-[minmax(0,1fr)]' : ''}`}>
      {line.length > 0 && <svg ref={el} className="block w-full h-auto" viewBox={`0 0 ${W} ${base + 30}`} role="img" aria-label={`Every stop's time in the pit lane, from ${s1(lo)} to ${s1(line.at(-1)!.pit_lane_s!)}`}>
        <path d={`M0 ${base}H${W}`} className="stroke-line"/>{ticks.map(s => <text key={s} x={x(s)} y={base + 21} textAnchor="middle" className="cp-axis">{s} s</text>)}
        {dots.map(({ p, at, k }) => <g key={p.driver.id + p.stop} className={`tint ${tyre(p.compound_to)}`} style={colour(p.driver.team.name, year)} {...tip(about(p))}>
          <circle cx={at} cy={base - r - 5 - k * (2 * r + 4)} r={r} className="fill-(color:--series) stroke-(color:--compound)" strokeWidth={r / 3}/></g>)}
        <text x={x(lo) - r} y={base + 21} className="fill-(color:--fastest) text-[12.5px] font-bold">▲ quickest: {line[0].driver.code} {s1(lo)}</text>
      </svg>}
      {beside.length > 0 && <div className="pl-6 border-l border-dashed border-line upto-900:pl-0 upto-900:border-l-0"><p className="mb-2 text-[12.5px] font-[650]">Long, or with a penalty</p>
        <ul className={`gap-x-6 gap-y-2 grid ${beside.length > 6 ? 'grid-cols-2' : ''} upto-900:grid-cols-[repeat(auto-fill,minmax(210px,1fr))]`}>{beside.map(p => <li key={p.driver.id + p.stop} className={`tint gap-2 flex items-center text-[13px] ${tyre(p.compound_to)}`} style={colour(p.driver.team.name, year)} {...tip(about(p))}>
          <i className="size-4 flex-none rounded-circle bg-(color:--series) border-[2.6px] border-(color:--compound)"/><b className="whitespace-nowrap tabular-nums">{p.driver.code} {s1(p.pit_lane_s!)}</b><span className="text-muted whitespace-nowrap">{why(p)}</span></li>)}</ul></div>}
    </div></section>
}

/** Each car's stops in a row, coloured against the middle stop, and what they lost together. */
function Cars({ d, year, quickest }: { d: EventPitStops; year: number; quickest: boolean }) {
  const by = useMemo(() => new Map(d.cars.map(c => [c.driver.id, d.stops.filter(p => p.driver.id === c.driver.id).sort((a, b) => a.stop - b.stop)])), [d])
  const best = (c: CarStops) => Math.min(...by.get(c.driver.id)!.map(p => p.pit_lane_s ?? Infinity), Infinity)
  const rows = quickest ? [...d.cars].sort((a, b) => best(a) - best(b)) : d.cars, half = Math.ceil(rows.length / 2), most = Math.max(...d.cars.map(c => c.stops))
  const row = (c: CarStops) => { const stops = by.get(c.driver.id)!
    return <li key={c.driver.id} data-driver={c.driver.id} className="tint min-h-11.75 gap-3 grid grid-cols-[30px_58px_minmax(0,1fr)_52px] upto-560:grid-cols-[52px_minmax(0,1fr)_44px] upto-560:*:first:hidden items-center" style={colour(c.driver.team.name, year)}>
      <small className="text-muted text-[12px]">{c.finish == null ? 'out' : `P${c.finish}`}</small>
      <b className="gap-2 flex items-center text-[14px]"><i className="w-1 h-6 rounded-xs bg-(color:--series)"/>{c.driver.code}</b>
      <span className="gap-2 flex flex-wrap py-1">{stops.length ? stops.map(p => <span key={p.stop} {...tip(about(p))} className={`relative px-2 py-1 gap-2 rounded-lg ${most > 5 ? 'min-w-17' : 'min-w-21.5'} flex items-center ${tyre(p.compound_to)} ${apart(p) ? 'bg-[color-mix(in_srgb,#f7bd3a_16%,var(--surface-2))]' : 'bg-surface-2'}`}
          style={apart(p) || p.pit_lane_s == null || d.middle_s == null ? undefined : heat(p.pit_lane_s, d.middle_s)}>
          <i className="size-4 flex-none rounded-circle border-[3px] border-(color:--compound)"/><span className="leading-[1.15]"><b className="block text-[13px] tabular-nums">{p.pit_lane_s == null ? '–' : p.pit_lane_s.toFixed(1)}</b><small className="text-[10.5px] opacity-75 whitespace-nowrap">lap {p.lap}</small></span>
          {(p.condition === 'sc' || p.condition === 'vsc' || p.condition === 'red') && <i className="absolute inset-x-2 -bottom-0.5 h-0.75 rounded-full" style={{ background: `var(--${p.condition})` }}/>}</span>)
        : <small className="text-muted text-[12.5px]">no stop</small>}</span>
      <b className={`text-right text-[13px] tabular-nums ${c.measured < c.stops ? 'text-muted font-medium' : ''}`} {...tip(c.stops > 0 && c.measured < c.stops && { who: c.driver.code, why: `${c.measured || 'None'} of the ${count(c.stops, 'stop')} could be measured. The table says why.` })}>{c.loss_s == null ? '–' : `${Math.round(c.loss_s)} s`}</b>
    </li> }
  return <section><h3 className={heading}>Car by car <span>seconds in the pit lane, teal quicker than the middle stop, rose slower; line below: under a safety car</span></h3>
    <div className="gap-x-10 grid grid-cols-2 upto-1000:grid-cols-[minmax(0,1fr)]">{[rows.slice(0, half), rows.slice(half)].map((part, k) => <div key={k}><p className={`text-right text-muted text-[11.5px] ${k ? 'upto-1000:hidden' : ''}`}>lost in all</p><ol>{part.map(row)}</ol></div>)}</div></section>
}

function Table({ d, year }: { d: EventPitStops; year: number }) {
  return <div className="tg-table-wrap"><table className="tg-table pit-table">
    <thead><tr><th>Lap</th><th>Driver</th><th>Stop</th><th>Tyres</th><th>Pit lane</th><th {...tip({ who: 'Time lost', text: 'From the timing line before the pits to the one after them, against the cars that stayed out beside it.' })}>Time lost</th><th {...tip({ who: 'Track', text: 'The state of the track when the car stopped: green, or behind a safety car.' })}>Track</th></tr></thead>
    <tbody>{d.stops.map((p, i) => <tr key={p.driver.id + p.stop} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
      <td className="fl-num">{p.lap}</td>
      <td><span className="pace-team tint" style={colour(p.driver.team.name, year)}><i/>{p.driver.code}<small>{teamDisplayName(p.driver.team.name, year)}</small></span></td>
      <td className="fl-num">{p.stop}</td>
      <td><span className="pit-tyres gap-2 inline-flex items-center"><Tyre compound={p.compound_from}/><span className="text-muted">→</span><Tyre compound={p.compound_to} used={p.fresh_tyre === false}/></span></td>
      <td className="fl-num">{p.pit_lane_s != null ? s1(p.pit_lane_s) : '–'}{apart(p) && <small className="block text-muted text-[11px] whitespace-normal max-w-60">{why(p)}</small>}</td>
      <td className="fl-num">{p.loss_s != null ? s1(p.loss_s) : <small className="pit-note">{p.note}</small>}</td>
      <td><span className={'px-2 py-0.5 rounded-pill border border-line inline-block text-[11.5px] text-muted [&.sc]:border-muted [&.sc]:text-ink [&.vsc]:border-muted [&.vsc]:text-ink [&.red]:border-muted [&.red]:text-ink ' + p.condition}>{CONDITIONS[p.condition] ?? p.condition}</span></td>
    </tr>)}</tbody>
  </table></div>
}
