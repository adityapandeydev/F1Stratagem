// Who each safety car, virtual safety car and red flag of a Grand Prix moved: places counting the stops still owed, just
// before it and at the end of the first green lap after it.
import { useLayoutEffect, useRef, useState } from 'react'
import { api, getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { EventSafetyCarLuck, SafetyCarCar, SafetyCarPeriod } from '../api/types/event-safety-car-luck'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { safetyCarLuck } from '../methods/race'
import { eventKey } from '../seasons/shared'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { count } from './Tyre'
import { tip } from '../ui/tip'

const KIND: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }
const TOOK: Record<string, string> = { under: 'stopped under it', just: 'had just stopped', owed: 'stayed out, a stop still owed', earlier: 'stopped earlier' }
const VIEWS = ['Chart', 'Table'] as const
type View = typeof VIEWS[number]

const sgn = (v: number) => v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0'
const secs = (v: number | null) => v == null ? '–' : `${v.toFixed(1)} s`
const laps = (p: SafetyCarPeriod) => p.from_lap == null ? '' : p.to_lap == null || p.to_lap === p.from_lap ? `lap ${p.from_lap}` : `laps ${p.from_lap}–${p.to_lap}`
const moved = (c: SafetyCarCar) => (c.place_before ?? 0) - (c.place_after ?? 0)
const tone = (c: SafetyCarCar) => moved(c) > 0 ? 'var(--better)' : moved(c) < 0 ? 'var(--worse)' : 'color-mix(in srgb, var(--muted) 60%, transparent)'

/** The slope chart: places before on the left, after on the right; a dashed line for a car that stayed out owing a stop. */
function Slopes({ p, year }: { p: SafetyCarPeriod; year: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(1200)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const set = () => setW(Math.max(560, el.clientWidth))
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const cars = p.cars, H = 30 * cars.length + 36, xl = Math.min(250, W * 0.2), xr = W - Math.min(250, W * 0.2), y = (k: number) => 30 + (k - 1) * 30
  const label = 'fill-muted text-[10.5px] font-bold tracking-[.12em]'
  // unchanged cars first, so the lines that moved are drawn on top
  const order = [...cars].sort((a, b) => Number(moved(a) !== 0) - Number(moved(b) !== 0))
  return <div ref={box} className="overflow-x-auto">
    <svg className="block mt-2" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Places before and after: ${cars.map(c => `${c.driver.code} ${c.place_before} to ${c.place_after}`).join(', ')}`}>
      <text x={xl} y={12} textAnchor="middle" className={label}>BEFORE · LAP {p.from_lap}</text>
      <text x={xr} y={12} textAnchor="middle" className={label}>AFTER · FIRST GREEN LAP</text>
      {order.map(c => { const b = c.place_before!, a = c.place_after!, col = tone(c), m = moved(c)
        return <g key={c.driver.code} className="tint" style={colour(c.driver.team.name, year)} {...tip({ who: c.driver.code, side: m ? `${sgn(m)} ${Math.abs(m) === 1 ? 'place' : 'places'}` : 'no change', steps: [[`P${b}`, `before, ${secs(c.gap_before_s)} behind`], [`P${a}`, `after, ${secs(c.gap_after_s)} behind`]], foot: TOOK[c.took ?? ''] })}>
          <line x1={xl} y1={y(b)} x2={xr} y2={y(a)} stroke={col} strokeWidth={2} strokeDasharray={c.took === 'owed' ? '5 4' : undefined}/>
          <circle cx={xl} cy={y(b)} r={5} fill={col} stroke="var(--surface)" strokeWidth={2}/>
          <circle cx={xr} cy={y(a)} r={5} fill={col} stroke="var(--surface)" strokeWidth={2}/>
          <rect x={xl - 142} y={y(b) - 7} width={3} height={14} rx={1.5} fill="var(--series)"/>
          <text x={xl - 16} y={y(b) + 4} textAnchor="end" className="fill-ink text-[13px] tabular-nums">
            <tspan className="fill-muted">P{b}</tspan>{'  '}<tspan className="font-bold">{c.driver.code}</tspan>{'  '}<tspan className="fill-muted text-[12px]">{secs(c.gap_before_s)}</tspan></text>
          <rect x={xr + 4} y={y(a) - 7} width={3} height={14} rx={1.5} fill="var(--series)"/>
          <text x={xr + 16} y={y(a) + 4} className="fill-ink text-[13px] tabular-nums">
            <tspan className="fill-muted">P{a}</tspan>{'  '}<tspan className="font-bold">{c.driver.code}</tspan>{'  '}<tspan className="fill-muted text-[12px]">{secs(c.gap_after_s)}</tspan>
            {m !== 0 && <>{'  '}<tspan className="font-bold" style={{ fill: col }}>{sgn(m)}</tspan></>}</text>
        </g> })}
    </svg>
  </div>
}

function Table({ p, year }: { p: SafetyCarPeriod; year: number }) {
  const th = 'pb-2 text-quiet text-[11px] font-bold tracking-[.12em] uppercase'
  return <div className="overflow-x-auto"><table className="w-full min-w-[620px] border-collapse text-[13.5px] tabular-nums">
    <thead><tr className="border-b border-line text-left"><th className={th}>Driver</th><th className={`${th} text-right`}>Before</th><th className={`${th} text-right`} {...tip({ who: 'Behind', text: 'The gap to the first car, with the stops each car still had to make added.' })}>Behind</th>
      <th className={`${th} text-right`}>After</th><th className={`${th} text-right`} {...tip({ who: 'Behind', text: 'The gap to the first car, with the stops each car still had to make added.' })}>Behind</th><th className={`${th} text-right`} {...tip({ who: 'Moved', text: 'Places gained (+) or lost (−) from before the safety car to the first green lap after it.' })}>Moved</th><th className={`${th} pl-6`}>Stops</th></tr></thead>
    <tbody>{p.cars.map(c => <tr key={c.driver.code} className="tint h-8.5 border-b border-[color-mix(in_srgb,var(--line)_55%,transparent)]" style={colour(c.driver.team.name, year)}>
      <td><span className="gap-2 inline-flex items-center"><i className="w-0.75 h-3.5 rounded-[2px] bg-(--series)"/><b>{c.driver.code}</b></span></td>
      <td className="text-right">P{c.place_before}</td><td className="text-right text-muted">{secs(c.gap_before_s)}</td>
      <td className="text-right">P{c.place_after}</td><td className="text-right text-muted">{secs(c.gap_after_s)}</td>
      <td className="text-right font-bold" style={{ color: moved(c) ? tone(c) : undefined }}>{moved(c) ? sgn(moved(c)) : '–'}</td>
      <td className="pl-6 text-muted">{TOOK[c.took ?? ''] ?? ''}</td></tr>)}</tbody>
  </table></div>
}

/** Safety-car luck for one Grand Prix: one neutralisation at a time when it had several. Hidden when the race had none. */
export function SafetyCarLuck({ year, round }: { year: number; round: number }) {
  const key = eventKey(year, round)
  const state = useApi(signal => year < 2018 ? Promise.resolve(null) : getJson<EventSafetyCarLuck>(`/api/v1/events/${key}/safety-car-luck`, signal), [key])
  const res = useApi(signal => api.results(key, signal), [key])
  const [pick, setPick] = useState<number | null>(null)
  const [view, setView] = useState<View>(() => matchMedia('(max-width: 640px)').matches ? 'Table' : 'Chart')
  const d = state.status === 'ok' ? state.data : null
  if (!d || !d.periods.length) return null
  const names = new Map(res.status === 'ok' ? res.data.results.map(r => [r.driver.id, r.driver.family_name]) : [])
  const name = (c: SafetyCarCar) => names.get(c.driver.id) ?? c.driver.code
  const measured = d.periods.filter(p => p.measured)
  const p = measured.find(x => x.seq === pick) ?? measured[0]
  const tab = (x: SafetyCarPeriod) => `${KIND[x.kind] ?? x.kind}, ${laps(x)}`
  const notes: Note[] = []
  const owed = p?.cars.filter(c => c.took === 'owed') ?? []
  if (owed.length) notes.push([`${owed.map(name).join(', ')} stayed out`, `${owed.length === 1 ? 'Still owed a stop' : 'Each still owed a stop'} and did not take the cheap one: the team's choice, not luck. Drawn dashed.`])
  for (const c of p?.left_out ?? []) notes.push([`${name(c)} not shown`, c.reason.charAt(0).toUpperCase() + c.reason.slice(1) + '.'])
  for (const x of d.periods.filter(x => !x.measured)) notes.push([`${tab(x)}: not measured`, x.reason.charAt(0).toUpperCase() + x.reason.slice(1) + '.'])
  if (p && p.neutral_loss_s == null) notes.push(p.neutral_stops
    ? ['No time for a stop under it', `${count(p.neutral_stops, 'stop')} while it was out, but fewer than three can be compared with cars that stayed out: the others joined the queue behind the safety car, or nearly everyone stopped on the same lap.`]
    : ['No stop under it', 'Nobody stopped while it was out, so there is no time for a stop under it.'])
  if (!p) return <Card className="champ-full" eyebrow="Safety-car luck" title="Who the safety car moved">
    <p className="card-sub">No neutralisation of this race could be measured.</p>
    <Method m={safetyCarLuck} notes={notes}/>
  </Card>
  const n = p.cars.length, two = p.cars.filter(c => Math.abs(moved(c)) >= 2).length
  const top = Math.max(...p.cars.map(moved)), best = p.cars.filter(c => moved(c) === top)
  const tile = 'm-0 px-4.5 py-4 rounded-[18px] border border-line bg-surface-2 grid gap-1 content-start'
  const small = 'text-[10.5px] tracking-[.12em] uppercase font-bold text-muted', big = 'text-[32px] font-light tracking-[-.03em] tabular-nums leading-[1.15] [&&]:upto-600:text-[26px]', sub = 'text-[12.5px] text-muted'
  const kindName = (KIND[p.kind] ?? p.kind).toLowerCase()
  return <Card className="champ-full" eyebrow="Safety-car luck" title={`Who the ${kindName} moved`}
    actions={<span className="gap-2 flex flex-wrap justify-end">
      {measured.length > 1 && <Segments label="Neutralisation" options={measured.map(tab)} value={tab(p)} change={v => setPick(measured.find(x => tab(x) === v)?.seq ?? null)}/>}
      <Segments label="View" options={VIEWS} value={view} change={setView}/></span>}>
    <p className="card-sub">{KIND[p.kind] ?? p.kind}, {laps(p)}. Each car’s place once every car has made the stops it still owed, just before it and at the end of the first green lap after it, with the seconds to the first.</p>
    <div className="mt-1.5 mb-5 gap-3.5 grid grid-cols-3 [&&]:upto-900:grid-cols-1">
      <p className={tile}><small className={small}>A stop under it</small><b className={`${big} text-better`}>{secs(p.neutral_loss_s)}</b>
        <span className={sub}>{p.green_loss_s != null && p.neutral_loss_s != null ? `against ${secs(p.green_loss_s)} under green: ${(p.green_loss_s - p.neutral_loss_s).toFixed(1)} s ${p.green_loss_s >= p.neutral_loss_s ? 'cheaper' : 'dearer'}` : `under green ${secs(p.green_loss_s)}`}</span></p>
      <p className={tile}><small className={small}>Moved two places or more</small><b className={big}>{two} of {n}</b>
        <span className={sub}>{d.usual_moved2 != null ? `at the races before, about ${Math.round(d.usual_moved2 * 100)} in 100` : 'cars compared'}</span></p>
      <p className={tile}><small className={small}>Gained most</small><b className={big}>{top > 0 ? sgn(top) : '–'}</b>
        <span className={sub}>{top > 0 ? `${best.map(name).join(', ')}${best.every(c => c.took === 'under') ? `: ${best.length === 1 ? 'stopped' : 'all stopped'} under it` : ''}` : 'nobody gained a place'}</span></p>
    </div>
    {view === 'Chart' ? <Slopes p={p} year={year}/> : <Table p={p} year={year}/>}
    {view === 'Chart' && <p className="mt-3 gap-x-5 gap-y-2 flex flex-wrap text-[12.5px] text-muted">
      <span className="gap-1.75 inline-flex items-center"><i className="w-4 h-0.5 bg-better"/>gained</span>
      <span className="gap-1.75 inline-flex items-center"><i className="w-4 h-0.5 bg-worse"/>lost</span>
      <span className="gap-1.75 inline-flex items-center"><i className="w-4 h-0.5 bg-[color-mix(in_srgb,var(--muted)_60%,transparent)]"/>same place</span>
      {owed.length > 0 && <span className="gap-1.75 inline-flex items-center"><i className="w-4 border-t-2 border-dashed border-muted"/>stayed out with a stop still owed: the team’s choice, not luck</span>}
    </p>}
    <Method m={safetyCarLuck} lead="Places and seconds at that moment, not at the flag: the race went on after it." notes={notes}/>
  </Card>
}
